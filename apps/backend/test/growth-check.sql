\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$ BEGIN
 IF current_database() !~ '^growth(0|1000|10000|50000|098[ab][123]|099([ab][123]|history|mix[125]))_test$'
    OR current_setting('erp.lab',true) IS DISTINCT FROM '096' THEN
   RAISE EXCEPTION 'Dedicated disposable 096 database required';
 END IF;
END $$;
SELECT 'scope',(SELECT count(*) FROM "Company"),(SELECT count(*) FROM "Branch"),
 (SELECT count(*) FROM "Product" WHERE "internalCode" ~ '^G[0-9]+$'),
 (SELECT count(*) FROM "Customer" WHERE number>100000),
 (SELECT count(*) FROM "PosSale" WHERE total=.20 AND "customerId" IS NOT NULL),
 (SELECT count(*) FROM "FinancialTitle" WHERE kind='PAYABLE'),
 (SELECT count(*) FROM "FinancialTitle" WHERE kind='RECEIVABLE');
with journals as (
select j."companyId", j."branchId",j.id,j.sealed,count(l.amount) as lines,sum(case when l.side='DEBIT' then l.amount else -l.amount end) as diff from "FinancialJournal" j left join "FinancialLine" l on (l."companyId",l."branchId",l."journalId")=(j."companyId",j."branchId",j.id) group by 1,2,3,4)
select current_database(),count(*),count(*) filter(where not sealed or lines=0 or diff<>0) from journals;
with balances as (
select p."companyId",p."branchId",p.id,p.free,p.reserved,p.blocked,p.checking,
coalesce(sum(m."deltaFree"),0) as f,coalesce(sum(m."deltaReserved"),0) as r,coalesce(sum(m."deltaBlocked"),0) as b,coalesce(sum(m."deltaChecking"),0) as c
from "StockPosition" p left join "StockMovement" m on (m."companyId",m."branchId",m."positionId")=(p."companyId",p."branchId",p.id)
group by p."companyId",p."branchId",p.id)
select 'positions',count(*),count(*) filter(where least(free,reserved,blocked,checking)<0 or (free,reserved,blocked,checking) is distinct from (f,r,b,c)) from balances;
select 'issues',count(*),count(*) filter(where m.id is null or m.type<>'SALE' or m."baseQuantity"<>a.quantity or m."positionId"<>a."positionId" or h.remaining<>0 or h.id is null)
from "PosAllocation" a left join "StockMovement" m on (m."companyId",m."branchId",m.id)=(a."companyId",a."branchId",a."issuedId")
left join "StockHold" h on (h."companyId",h."branchId",h.id)=(a."companyId",a."branchId",a."holdId") where a."issuedId" is not null;
select 'events',count(*),count(*) filter(where rev<>1 or cost<>1) from (select "companyId","branchId","saleId",count(*) filter(where kind='SALE') rev,count(*) filter(where kind='SALE_COST') cost from "FinancialPosEvent" where kind in ('SALE','SALE_COST') group by 1,2,3) e;
SELECT 'cash',count(*),count(*) FILTER(WHERE p.id IS NULL OR p.amount<>s.total OR p.kind<>'CASH' OR p.state<>'INTERNAL'
 OR e."journalId" IS NULL OR cost."journalId" IS NULL OR cost."rawCost" IS DISTINCT FROM .03)
 FROM "PosSale" s LEFT JOIN "PosPayment" p ON (s."companyId",s."branchId",s.id)=(p."companyId",p."branchId",p."saleId")
 LEFT JOIN "FinancialPosEvent" e ON (s."companyId",s."branchId",s.id)=(e."companyId",e."branchId",e."saleId") AND e.kind='SALE'
 LEFT JOIN "FinancialPosEvent" cost ON (s."companyId",s."branchId",s.id)=(cost."companyId",cost."branchId",cost."saleId") AND cost.kind='SALE_COST'
 WHERE s.total=.20 AND s.state='COMPLETED';
SELECT 'audit',count(*),count(*) FILTER(WHERE events<>4 OR actions<>4) FROM (
 SELECT s."companyId",s."branchId",s.id,count(a.id) events,count(distinct a.action) actions
 FROM "PosSale" s LEFT JOIN "AuditEvent" a ON (a."companyId",a."branchId",a."entityId")=(s."companyId",s."branchId",s.id)
 AND a.entity='PosSale' AND a.action IN ('pos.sale.create','pos.sale.prepared','pos.payment.record','pos.sale.completed')
 WHERE s.total=.20 AND s.state='COMPLETED' GROUP BY 1,2,3) t;
SELECT 'valuation',count(*),count(*) FILTER(WHERE (v.quantity,v.average,v.value) IS DISTINCT FROM (.9,3,2.7)
 OR (x.free,x.reserved) IS DISTINCT FROM (.9,0::numeric))
 FROM "Product" p LEFT JOIN "StockPosition" x ON (x."companyId",x."productId")=(p."companyId",p.id)
 LEFT JOIN "StockValuation" v ON (v."companyId",v."branchId",v."productId")=(x."companyId",x."branchId",x."productId")
 WHERE p."internalCode" ~ '^G[0-9]+$';
SELECT 'deadlocks',deadlocks FROM pg_stat_database WHERE datname=current_database();
-- In the 09.8 and 09.9 fixtures there are no transfers in transit.
SELECT current_database() ~ '^growth(098[ab][123]|099([ab][123]|history|mix[125]))_test$' AS pos_batch \gset
\if :pos_batch
WITH paid AS (
 SELECT s."companyId",s."branchId",s.id,s.total,
   -- The opening fixture imports a legacy sale with credit recorded only as an obligation.
   coalesce(sum(p.amount) FILTER (WHERE p.state IN ('INTERNAL','MANUAL_CONFIRMED','REFUND_PENDING','REFUNDED')),0)
   + CASE WHEN s.cart='[]'::jsonb AND count(*) FILTER (WHERE p.kind='STORE_CREDIT')=0 THEN
     coalesce((SELECT o.original FROM "PosCreditObligation" o
       WHERE (o."companyId",o."branchId",o."saleId")=(s."companyId",s."branchId",s.id)),0)
     ELSE 0 END AS gross
 FROM "PosSale" s LEFT JOIN "PosPayment" p
 ON (s."companyId",s."branchId",s.id)=(p."companyId",p."branchId",p."saleId")
 WHERE s.state='COMPLETED' GROUP BY 1,2,3,4,s.cart
)
SELECT 'gross_payments',count(*),count(*) FILTER (WHERE gross IS DISTINCT FROM total) FROM paid;
WITH quantities AS (
 SELECT "companyId","branchId","productId",sum(free+reserved+blocked+checking) qty
 FROM "StockPosition" GROUP BY 1,2,3
)
SELECT 'valuation_quantity',count(*),count(*) FILTER(WHERE v.quantity IS DISTINCT FROM q.qty)
FROM quantities q FULL JOIN "StockValuation" v USING ("companyId","branchId","productId");
SELECT 'orphan_operations',count(*) FROM "StockOperation" WHERE action IN ('pos.reserve','pos.issue') AND result IS NULL;
SELECT 'incorrect_journal_debit',count(*) FROM "PosSale" s
JOIN "FinancialPosEvent" e ON (e."companyId",e."branchId",e."saleId")=(s."companyId",s."branchId",s.id)
WHERE s.total=.20 AND s.state='COMPLETED' AND e.kind IN ('SALE','SALE_COST') AND NOT EXISTS (
 SELECT 1 FROM "FinancialLine" l WHERE (l."companyId",l."branchId",l."journalId")=(e."companyId",e."branchId",e."journalId")
 AND l.side='DEBIT' GROUP BY l."journalId" HAVING sum(l.amount)=CASE WHEN e.kind='SALE' THEN .20 ELSE .03 END);
SELECT 'duplicate_issues', count(*) FROM (
 SELECT "companyId","branchId","issuedId" FROM "PosAllocation" WHERE "issuedId" IS NOT NULL
 GROUP BY 1,2,3 HAVING count(*)>1
) repeated;
\endif
COMMIT;
