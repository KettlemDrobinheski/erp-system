-- psql only. Run after the cash sale fixture. No triggers or constraints disabled.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() !~ '^growth(0|1000|10000|50000|099history)_test$'
    OR current_setting('erp.lab',true) IS DISTINCT FROM '096' THEN
   RAISE EXCEPTION 'Dedicated disposable 096 database required';
 END IF;
END $$;
CREATE TEMP TABLE ref AS
SELECT s."companyId" c,s."branchId" b,s."operatorId" a,s."sessionId" sess,s.cart,
 i."productId" orig,i."unitId" u,i.source,p."categoryId" cat,p.kind,p."sellingMode" sm,
 x."locationId" loc,x."lotKey" lot,j."competenceDate" posting_day,gen_random_uuid() vendor
FROM "PosSale" s JOIN "PosSaleItem" i ON (s."companyId",s."branchId",s.id)=(i."companyId",i."branchId",i."saleId")
JOIN "Product" p ON (p."companyId",p.id)=(i."companyId",i."productId")
JOIN "StockPosition" x ON (x."companyId",x."branchId",x."productId")=(s."companyId",s."branchId",p.id)
JOIN "FinancialJournal" j ON (j."companyId",j."branchId")=(s."companyId",s."branchId")
WHERE s.id=:'sample'::uuid AND s.total=.20 AND s.state='COMPLETED' LIMIT 1;
SELECT 1/count(*) FROM ref;
CREATE TEMP TABLE cats AS SELECT code,id FROM "FinancialCategory",ref WHERE "companyId"=c;
CREATE TEMP TABLE cash AS SELECT id FROM "FinancialAccount",ref WHERE "companyId"=c AND "branchId"=b AND code='CASH-A';
INSERT INTO "Supplier" ("companyId",id,code,"personType","legalName",document,"updatedAt","createdById")
SELECT c,vendor,'GROWTH','COMPANY','Fornecedor teste','11222333000181',now(),a FROM ref;
CREATE TEMP TABLE goods (n int,p uuid,cust uuid,x uuid,entry uuid,title uuid,tj uuid,label text) ON COMMIT DELETE ROWS;
CREATE TEMP TABLE sales (n int,p uuid,cust uuid,x uuid,label text,k int,s uuid,i uuid,h uuid,m uuid,r uuid,o uuid,j uuid,cost uuid,ts timestamptz) ON COMMIT DELETE ROWS;
CREATE TEMP TABLE journals (id uuid,amt numeric,dr text,cr text,description text) ON COMMIT DELETE ROWS;
CREATE PROCEDURE pg_temp.fill(volume int) LANGUAGE plpgsql AS $$
BEGIN
 IF current_database() = 'growth099history_test' AND volume <> 1000 THEN RAISE EXCEPTION 'Invalid history volume'; END IF;
 IF volume NOT IN (0,1000,10000,50000) THEN RAISE EXCEPTION 'Invalid volume'; END IF;
 FOR batch IN 1..volume/50 LOOP
 INSERT INTO goods SELECT n,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'Teste '||lpad(n::text,6,'0')
 FROM generate_series(50*batch-49,50*batch) n;
 INSERT INTO "Product" ("companyId",id,"internalCode",sku,name,"posDescription","categoryId","baseUnitId",kind,"sellingMode","trackStock","defaultPrice","defaultCost","updatedAt","createdById")
 SELECT c,p,'G'||n,'G'||n,label,label,cat,u,kind,sm,true,20,3,now(),a FROM goods,ref;
 INSERT INTO "BranchProduct" ("companyId","branchId","productId",available,price,cost,"updatedAt")
 SELECT c,b,p,true,20,3,now() FROM goods,ref;
 INSERT INTO "Customer" ("companyId",id,number,person,name,origin,"createdById","updatedAt")
 SELECT c,cust,100000+n,'INDIVIDUAL',label,'TEST',a,now() FROM goods,ref;
 INSERT INTO "StockPosition" ("companyId","branchId",id,"productId","baseUnitId","locationId","lotKey")
 SELECT c,b,x,p,u,loc,lot FROM goods,ref;
 INSERT INTO "StockOperation" ("companyId",id,key,fingerprint,action,"actorId",result)
 SELECT c,entry,entry::text,repeat(md5(entry::text),2),'entry',a,'{"changed":1}' FROM goods,ref;
 INSERT INTO "StockMovement" ("companyId","branchId",id,"positionId","operationId","unitId",type,quantity,factor,"baseQuantity","unitCost","totalValue","afterAverage","beforeValue","afterValue","beforeBranch","afterBranch","deltaFree","beforeBalance","afterBalance",revision)
 SELECT c,b,gen_random_uuid(),x,entry,u,'MANUAL_ENTRY',1,1,1,3,3,3,0,3,0,1,1,0,1,1 FROM goods,ref;
 INSERT INTO sales SELECT n,p,cust,x,label,k,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),statement_timestamp()-(volume*10-n*10+10-k)*interval '1 millisecond'
 FROM goods CROSS JOIN generate_series(1,10) k;
 INSERT INTO "PosSale" ("companyId","branchId",id,"sessionId","operatorId",number,"customerId",subtotal,total,cart,"createdAt")
 SELECT c,b,s,sess,a,100000+n*10+k,cust,.20,.20,replace(cart::text,orig::text,p::text)::jsonb,ts FROM sales,ref;
 INSERT INTO "PosSaleItem" ("companyId","branchId","saleId",id,"productId","unitId",line,name,quantity,factor,"baseQuantity","unitPrice",source,gross,discount,surcharge,total,tracked)
 SELECT c,b,s,i,p,u,1,label,.01,1,.01,20,source,.20,0,0,.20,true FROM sales,ref;
 INSERT INTO "StockOperation" ("companyId",id,key,fingerprint,action,"actorId","originId",result)
 SELECT c,v.id,v.id::text,repeat(md5(v.id::text),2),v.act,a,s,'{"changed":1}' FROM sales CROSS JOIN ref
 CROSS JOIN LATERAL (VALUES(r,'pos.reserve'),(o,'pos.issue')) v(id,act);
 INSERT INTO "StockMovement" ("companyId","branchId",id,"positionId","operationId","unitId",type,quantity,factor,"baseQuantity","unitCost","totalValue","beforeAverage","afterAverage","beforeValue","afterValue","beforeBranch","afterBranch","deltaFree","deltaReserved","beforeBalance","afterBalance",revision,"createdAt")
 SELECT c,b,CASE WHEN issue THEN m ELSE gen_random_uuid() END,x,CASE WHEN issue THEN o ELSE r END,u,
 (CASE WHEN issue THEN 'SALE' ELSE 'HOLD' END)::"StockMovementKind",.01,1,.01,3,CASE WHEN issue THEN .03 ELSE 0 END,3,3,
 q*3,(q-d)*3,q,q-d,CASE WHEN issue THEN 0 ELSE -.01 END,CASE WHEN issue THEN -.01 ELSE .01 END,q,q-d,2*k+issue::int,ts
 FROM sales CROSS JOIN ref CROSS JOIN (VALUES(false),(true)) f(issue)
 CROSS JOIN LATERAL (SELECT 1.01-.01*k q,.01*issue::int d) bal ORDER BY n,k,issue;
 INSERT INTO "StockValuation" ("companyId","branchId","productId",quantity,average,value) SELECT c,b,p,.90,3,2.70 FROM goods,ref;
 INSERT INTO "StockHold" ("companyId","branchId",id,"positionId",kind,original,remaining,"createdAt") SELECT c,b,h,x,'RESERVED',.01,0,ts FROM sales,ref;
 INSERT INTO "PosAllocation" ("companyId","branchId","saleId","itemId",id,"positionId","holdId",quantity,"issuedId") SELECT c,b,s,i,gen_random_uuid(),x,h,.01,m FROM sales,ref;
 INSERT INTO "PosPayment" ("companyId","branchId","saleId",id,kind,state,amount,tendered,change,"recordedById","createdAt") SELECT c,b,s,gen_random_uuid(),'CASH','INTERNAL',.20,.20,0,a,ts FROM sales,ref;
 INSERT INTO "PosCashMovement" ("companyId","branchId",id,"sessionId",kind,"originId",amount,"actorId",reason,"createdAt") SELECT c,b,gen_random_uuid(),sess,'SALE',s,.20,a,'Teste',ts FROM sales,ref;
 ANALYZE sales;
 UPDATE "PosSale" t SET state='COMPLETED',"completedAt"=ts FROM sales,ref WHERE (t."companyId",t."branchId",t.id)=(c,b,s);
 INSERT INTO journals SELECT j,.20,'CAT-A','CAT-R','Venda' FROM sales UNION ALL SELECT cost,.03,'CAT-G','CAT-S','CMV' FROM sales
 UNION ALL SELECT tj,3,CASE WHEN n%2=0 THEN 'CAT-S' ELSE 'CAT-C' END,CASE WHEN n%2=0 THEN 'CAT-P' ELSE 'CAT-R' END,'Titulo' FROM goods;
 INSERT INTO "FinancialJournal" ("companyId","branchId",id,"actorId","competenceDate","cashDate",description)
 SELECT c,b,id,a,posting_day,CASE WHEN dr='CAT-A' THEN posting_day END,description FROM journals,ref;
 INSERT INTO "FinancialLine" ("companyId","branchId","journalId",number,"categoryId","accountId",side,amount)
 SELECT c,b,j.id,v.num,ct.id,CASE WHEN v.code='CAT-A' THEN cash.id END,v.side::"FinancialSide",amt
 FROM journals j CROSS JOIN LATERAL (VALUES (1,dr,'DEBIT'),(2,cr,'CREDIT')) v(num,code,side) JOIN cats ct ON ct.code=v.code CROSS JOIN cash CROSS JOIN ref;
 ANALYZE journals;
 UPDATE "FinancialJournal" t SET sealed=true FROM journals j,ref WHERE (t."companyId",t."branchId",t.id)=(c,b,j.id);
 INSERT INTO "FinancialPosEvent" ("companyId","branchId",kind,"sourceId","saleId","occurredAt","journalId","rawCost")
 SELECT c,b,v.kind::"FinancialPosEventKind",s,s,ts,v.id,v.raw FROM sales CROSS JOIN ref CROSS JOIN LATERAL (VALUES('SALE',j,null::numeric),('SALE_COST',cost,.03)) v(kind,id,raw);
 INSERT INTO "FinancialTitle" ("companyId","branchId",id,kind,"customerId","supplierId",reference,description,amount,"controlCategoryId","journalId")
 SELECT c,b,title,(CASE WHEN n%2=0 THEN 'PAYABLE' ELSE 'RECEIVABLE' END)::"FinancialTitleKind",CASE WHEN n%2=1 THEN cust END,CASE WHEN n%2=0 THEN vendor END,'G'||n,label,3,ct.id,tj FROM goods,ref,cats ct WHERE ct.code=CASE WHEN n%2=0 THEN 'CAT-P' ELSE 'CAT-C' END;
 INSERT INTO "FinancialInstallment" ("companyId","branchId","titleId",number,"dueDate",principal) SELECT c,b,title,1,posting_day+(n%90),3 FROM goods,ref;
 INSERT INTO "AuditEvent" (id,"companyId","branchId","actorId",action,entity,"entityId",changes,"createdAt")
 SELECT gen_random_uuid(),c,b,a,act,'PosSale',s,'{"synthetic":true}',ts FROM sales,ref,unnest(array['pos.sale.create','pos.sale.prepared','pos.payment.record','pos.sale.completed']) act;
 COMMIT;
 IF batch=1 THEN ANALYZE; END IF;
 IF batch%100=0 THEN RAISE NOTICE '% sales',batch*500; END IF;
 END LOOP;
END $$;
-- Avoid cached sequential plans in per-row triggers planned on nearly empty tables.
-- This psql connection is separate from the measured application and EXPLAIN sessions.
SET enable_seqscan = off;
SET jit = off;
SET pg_stat_statements.track = 'all';
CALL pg_temp.fill(:volume);
RESET enable_seqscan;
RESET jit;
ANALYZE;
SELECT pg_size_pretty(pg_database_size(current_database()));
