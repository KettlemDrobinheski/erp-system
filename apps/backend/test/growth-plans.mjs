import pg from 'pg';

// Run against the isolated disk fixture after the HTTP windows. Never print SQL or parameters.
const url = new URL(process.env.POS_TEST_DATABASE_URL);
if (url.host !== '127.0.0.1:55440' || !/^\/growth(0|1000|10000|50000)_test$/.test(url.pathname) || url.search)
  throw new Error('Expected a disposable growth database');
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const emit = (label, data) => console.log(label, JSON.stringify(data));
const median = (values) => values.sort((a,b) => a-b)[Math.floor(values.length / 2)];
const walk = (node) => [node, ...(node.Plans ?? []).flatMap(walk)];
async function measure(label, sql, args, times = 3) {
  const samples = [];
  for (let n = 0; n < times; n++) {
    const [row] = await query('EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ' + sql, args);
    samples.push(row['QUERY PLAN'][0]);
  }
  const nodes = walk(samples.at(-1).Plan);
  const root = nodes[0];
  emit(label, {
    ms: +median(samples.map(x => x['Execution Time'])).toFixed(3),
    hits: root['Shared Hit Blocks'], reads: root['Shared Read Blocks'], temp: root['Temp Written Blocks'],
    removed: nodes.reduce((sum,x) => sum + (x['Rows Removed by Filter'] ?? 0) * x['Actual Loops'], 0),
    wal: median(samples.map(x => x.Plan['WAL Bytes'])),
    plan: nodes.map(x => x['Index Name'] || x['Node Type'] + (x['Relation Name'] || '')).join('/'),
  });
}
try {
  const [marker] = await query("SELECT current_database() db, current_setting('erp.lab',true) lab");
  if (marker.lab !== '096' || '/' + marker.db !== url.pathname) throw new Error('Wrong lab');
  const [{ c,b,s,actor }] = await query(`SELECT "companyId" c,"branchId" b,id s,"operatorId" actor FROM "PosSale"
    WHERE total=.20 AND state='COMPLETED' ORDER BY number DESC LIMIT 1`);
  const scope = [c,b];
  const volume = Number(url.pathname.match(/\d+/)[0]);
  const deep = Math.max(0, volume-100);
  const where = '"companyId"=$1 AND "branchId"=$2';
  const expiry = `SELECT id FROM "PosSale" WHERE ${where} AND state='PAYMENT_PENDING'
    AND "preparedUntil"<=now() ORDER BY "preparedUntil" LIMIT 4`;
  const journals = `SELECT * FROM "FinancialJournal" WHERE ${where} AND sealed
    ORDER BY "competenceDate" DESC,id ASC LIMIT 100`;
  emit('stats', await query(`SELECT calls,round(total_exec_time::numeric,1) ms,round(mean_exec_time::numeric,3) avg,
    shared_blks_read reads, substring(query from '(?:FROM|INTO|UPDATE) "?(?:public"\\."|public\\.)?([A-Za-z]+)') relation,
    split_part(ltrim(query),' ',1) op,query LIKE '%preparedUntil%' expiration,
    query LIKE '%pg_advisory%' advisory,query LIKE '%ORDER BY%preparedUntil%' expiry_sort
    FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND toplevel AND calls>20 AND query NOT LIKE '%pg_stat_statements%' ORDER BY total_exec_time DESC LIMIT 8`));
  emit('usage',await query(`SELECT indexrelname,idx_scan,pg_relation_size(indexrelid) bytes FROM pg_stat_user_indexes
    WHERE relname IN ('PosSale','PosAllocation','FinancialJournal','StockMovement') ORDER BY indexrelname`));
  emit('duplicates',await query(`SELECT a.indexrelid::regclass::text first_idx,b.indexrelid::regclass::text second_idx
    FROM pg_index a JOIN pg_index b ON a.indrelid=b.indrelid AND a.indexrelid<b.indexrelid
    WHERE a.indrelid IN (SELECT relid FROM pg_stat_user_tables) AND a.indkey=b.indkey
      AND a.indclass=b.indclass AND a.indcollation=b.indcollation AND a.indoption=b.indoption
      AND a.indexprs IS NULL AND b.indexprs IS NULL AND a.indpred IS NULL AND b.indpred IS NULL`));
  for (const [suffix,offset] of [['first',0],['deep',deep]]) {
    await measure('products.'+suffix,'SELECT * FROM "Product" WHERE "companyId"=$1 AND "disabledAt" IS NULL ORDER BY name,id LIMIT 100 OFFSET $2',[c,offset]);
    await measure('customers.'+suffix,'SELECT * FROM "Customer" WHERE "companyId"=$1 ORDER BY number,id LIMIT 100 OFFSET $2',[c,offset]);
    await measure('sales.'+suffix,`SELECT * FROM "PosSale" WHERE ${where} ORDER BY "createdAt" DESC,id LIMIT 100 OFFSET $3`,[c,b,suffix==='first'?0:Math.max(0,volume*10-100)]);
  }
  if (deep) {
    const [customer] = await query('SELECT number FROM "Customer" WHERE "companyId"=$1 ORDER BY number,id LIMIT 1 OFFSET $2',[c,deep-1]);
    await measure('customers.cursor','SELECT * FROM "Customer" WHERE "companyId"=$1 AND number>$2 ORDER BY number,id LIMIT 100',[c,customer.number]);
    const [sale] = await query(`SELECT "createdAt",id FROM "PosSale" WHERE ${where} ORDER BY "createdAt" DESC,id LIMIT 1 OFFSET $3`,[c,b,volume*10-101]);
    await measure('sales.cursor',`SELECT * FROM "PosSale" WHERE ${where} AND "createdAt"<=$3 AND ("createdAt"<$3 OR id>$4)
      ORDER BY "createdAt" DESC,id LIMIT 100`,[c,b,sale.createdAt,sale.id]);
    const [cursor] = await query('SELECT name,id FROM "Product" WHERE "companyId"=$1 AND "disabledAt" IS NULL ORDER BY name,id LIMIT 1 OFFSET $2',[c,deep-1]);
    await measure('products.cursor','SELECT * FROM "Product" WHERE "companyId"=$1 AND "disabledAt" IS NULL AND (name,id)>($2,$3) ORDER BY name,id LIMIT 100',[c,cursor.name,cursor.id]);
  }
  await measure('sales.session',`SELECT t.* FROM "PosSale" t JOIN "PosSession" p
    ON (p."companyId",p."branchId",p.id)=(t."companyId",t."branchId",t."sessionId")
    WHERE t."companyId"=$1 AND t."branchId"=$2 AND t."operatorId"=$3 AND NOT (p.state='CLOSING' AND EXISTS
      (SELECT 1 FROM "PosClosing" z WHERE (z."companyId",z."branchId",z."sessionId")=(p."companyId",p."branchId",p.id)
       AND z.blind AND z."operatorId"=$3)) ORDER BY t."createdAt" DESC,t.id LIMIT 100`,[c,b,actor]);
  await measure('payment',`SELECT id,kind,state,amount,schedule FROM "PosPayment" WHERE ${where} AND "saleId"=$3 AND state NOT IN ('REJECTED','REFUNDED')`,[c,b,s]);
  await measure('holds',`SELECT a.id,h.remaining FROM "PosAllocation" a JOIN "StockHold" h
    ON (h."companyId",h."branchId",h.id)=(a."companyId",a."branchId",a."holdId")
    WHERE a."companyId"=$1 AND a."branchId"=$2 AND a."saleId"=$3`,[c,b,s]);
  await measure('stock',`SELECT "productId",sum(free),sum(reserved) FROM "StockPosition" WHERE ${where}
    GROUP BY "productId" ORDER BY "productId" LIMIT 100`,scope);
  await measure('moves',`SELECT m.id,m.sequence,x."productId" FROM "StockMovement" m JOIN "StockPosition" x
    ON (x."companyId",x."branchId",x.id)=(m."companyId",m."branchId",m."positionId")
    WHERE m."companyId"=$1 AND m."branchId"=$2 ORDER BY m.sequence DESC LIMIT 100`,scope);
  for (const kind of ['PAYABLE','RECEIVABLE']) await measure(kind,`SELECT t.id,i.principal,i."dueDate"
    FROM (SELECT * FROM "FinancialTitle" WHERE ${where} AND kind=$3 ORDER BY id LIMIT 100) t
    JOIN "FinancialInstallment" i ON (i."companyId",i."branchId",i."titleId")=(t."companyId",t."branchId",t.id)`,[c,b,kind]);
  await measure('lines',`SELECT l.* FROM (${journals}) j JOIN "FinancialLine" l
    ON (l."companyId",l."branchId",l."journalId")=(j."companyId",j."branchId",j.id)`,scope);
  const proposals = [
    ['expiry',expiry,'"PosSale" ("companyId","branchId",state,"preparedUntil")',
      `INSERT INTO "PosSale" ("companyId","branchId",id,"sessionId","operatorId",number,cart,state,"preparedUntil")
       SELECT $1,$2,gen_random_uuid(),"sessionId","operatorId",2000000+n,cart,'PAYMENT_PENDING',now()+interval '10 minutes'
       FROM "PosSale" CROSS JOIN generate_series(1,500) n WHERE ${where} AND id=$3`],
    ['history',journals,'"FinancialJournal" ("companyId","branchId","competenceDate" DESC,id ASC) WHERE sealed',
      `INSERT INTO "FinancialJournal" ("companyId","branchId",id,"actorId","competenceDate",description)
       SELECT $1,$2,n,"operatorId",current_date,'Test' FROM "PosSale" CROSS JOIN unnest($4::uuid[]) n
       WHERE ${where} AND id=$3`],
  ];
  const ids = (await query('SELECT gen_random_uuid() id FROM generate_series(1,500)')).map(x => x.id);
  for (const [name,read,index,write] of proposals) {
    for (const variant of ['A','B','B2','A2']) {
      await query('BEGIN');
      try {
        if (variant.startsWith('B')) {
          const at = performance.now();
          await query('CREATE INDEX lab_candidate ON '+index);
          const [size] = await query("SELECT pg_relation_size('lab_candidate') bytes");
          emit(name+'.build',{ms:Math.round(performance.now()-at),...size});
        }
        await measure(name+'.'+variant,read,scope);
        if (name === 'history' && deep) {
          const offset = volume * 10 - 100;
          const [anchor] = await query(journals.replace('LIMIT 100','LIMIT 1 OFFSET $3'),[c,b,offset-1]);
          await measure('history.deep.'+variant,journals+' OFFSET $3',[c,b,offset]);
          await measure('history.cursor.'+variant, `SELECT * FROM (
            (${journals.replace('AND sealed','AND sealed AND "competenceDate"=$3 AND id>$4')})
            UNION ALL
            (${journals.replace('AND sealed','AND sealed AND "competenceDate"<$3')})
          ) t ORDER BY "competenceDate" DESC,id LIMIT 100`,[c,b,anchor.competenceDate,anchor.id]);
        }
        await query('SAVEPOINT scratch');
        await measure(name+'.write.'+variant,write,name === 'history' ? [c,b,s,ids] : [c,b,s],1);
        if (name === 'history') await measure('seal.'+variant,
          `UPDATE "FinancialJournal" SET sealed=true WHERE ${where} AND id=ANY($3::uuid[])
             AND NOT sealed`,[c,b,ids],1);
        // These uncommitted probes must never become ERP records.
        await query('ROLLBACK TO SAVEPOINT scratch');
      } finally { await query('ROLLBACK'); }
    }
  }
} finally { await db.end(); }
