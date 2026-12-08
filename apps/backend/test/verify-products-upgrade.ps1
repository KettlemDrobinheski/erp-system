$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Push-Location $root
$container = 'erp-stage05-upgrade-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$previousUrl = $env:DATABASE_URL
$previousPassword = $env:POSTGRES_PASSWORD
$started = $false

function Assert-Exit([string]$message) {
  if ($LASTEXITCODE -ne 0) { throw $message }
}

try {
  $env:POSTGRES_PASSWORD = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
  Assert-Exit 'Não foi possível gerar credencial descartável.'
  docker run --rm -d --name $container --tmpfs /var/lib/postgresql/data -p 127.0.0.1::5432 -e POSTGRES_PASSWORD postgres:17.12-bookworm | Out-Null
  Assert-Exit 'Não foi possível iniciar o contêiner descartável.'
  $started = $true
  $ready = $false
  for ($i = 0; $i -lt 35; $i++) {
    docker exec $container pg_isready -h 127.0.0.1 -U postgres -q
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'PostgreSQL descartável indisponível.' }

  docker exec $container createdb -U postgres erp_stage05_upgrade
  Assert-Exit 'Não foi possível criar o banco de teste.'
  $port = docker port $container 5432/tcp
  Assert-Exit 'Porta do PostgreSQL indisponível.'
  if ($port -notmatch '^127\.0\.0\.1:(\d+)$') { throw 'Publicação fora do loopback.' }
  $env:DATABASE_URL = "postgresql://postgres:$($env:POSTGRES_PASSWORD)@$port/erp_stage05_upgrade"

  $legacy = Join-Path $env:TEMP ($container + '-migrations')
  [IO.Directory]::CreateDirectory($legacy) | Out-Null
  $migrationRoot = Join-Path $root 'apps/backend/prisma/migrations'
  foreach ($name in @('20261206000000_initial_baseline', '20261206000100_authentication', '20261206000200_multi_company_rbac')) {
    Copy-Item -LiteralPath (Join-Path $migrationRoot $name) -Destination $legacy -Recurse
  }
  Copy-Item -LiteralPath (Join-Path $migrationRoot 'migration_lock.toml') -Destination $legacy
  $schema = (Join-Path $root 'apps/backend/prisma/schema.prisma') | ConvertTo-Json -Compress
  $migrations = $legacy | ConvertTo-Json -Compress
  $config = Join-Path $legacy 'legacy.config.mjs'
  [IO.File]::WriteAllText($config, "export default { schema: $schema, migrations: { path: $migrations }, datasource: { url: process.env.DATABASE_URL } };")
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar as três migrações antigas.'

  @'
BEGIN;
INSERT INTO "User" ("id","email","passwordHash") VALUES
  ('00000000-0000-4000-8000-000000000001','fixture@example.test','fixture-sem-senha');
INSERT INTO "Session" ("id","userId","refreshHash","expiresAt") VALUES
  ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',repeat('0',64),CURRENT_TIMESTAMP + interval '1 day');
INSERT INTO "Company" ("id","legalName","tradeName","document","updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000003','Fixture Ltda','Fixture','FIXTURE0500',CURRENT_TIMESTAMP);
INSERT INTO "Branch" ("companyId","id","code","name","address","headquarters","updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004','MATRIZ','Matriz','Rua Teste 1',true,CURRENT_TIMESTAMP);
INSERT INTO "Membership" ("companyId","id","userId","name","updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000005',
   '00000000-0000-4000-8000-000000000001','Titular',CURRENT_TIMESTAMP);
INSERT INTO "Role" ("companyId","id","name","kind") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000006','Personalizado','CUSTOM');
INSERT INTO "RolePermission" ("companyId","roleId","permissionKey") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000006','products.read');
INSERT INTO "MemberRole" ("companyId","membershipId","roleId") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000006');
INSERT INTO "MemberBranch" ("companyId","membershipId","branchId") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000004');
COMMIT;
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar registros sintéticos da Etapa 04.'

  $snapshot = @'
SELECT jsonb_build_array(
  (SELECT to_jsonb(u) FROM "User" u),
  (SELECT to_jsonb(s) FROM "Session" s),
  (SELECT to_jsonb(c) - 'timeZone' FROM "Company" c),
  (SELECT to_jsonb(b) FROM "Branch" b),
  (SELECT to_jsonb(m) FROM "Membership" m),
  (SELECT to_jsonb(r) FROM "Role" r),
  (SELECT jsonb_agg(to_jsonb(p) ORDER BY "permissionKey") FROM "RolePermission" p),
  (SELECT to_jsonb(r) FROM "MemberRole" r),
  (SELECT to_jsonb(b) FROM "MemberBranch" b)
);
'@
  $before = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar os registros anteriores.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261206000300_product_catalog') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a Etapa 05 no banco descartável.'
  $after = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar os registros após o upgrade.'
  if ($before -cne $after) { throw 'O upgrade alterou dados ou concessões existentes.' }

  $counts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "MeasureUnit"), (SELECT "timeZone" FROM "Company");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir o catálogo e as unidades.'
  if ($counts -ne '61|10|America/Sao_Paulo') { throw 'Catálogo, unidades ou fuso padrão divergentes.' }

  @'
BEGIN;
INSERT INTO "Category" ("companyId","id","code","name","updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000007','FIXTURE','Categoria sintética',CURRENT_TIMESTAMP);
INSERT INTO "Product" ("companyId","id","internalCode","sku","name","posDescription","categoryId","baseUnitId",
  "kind","sellingMode","defaultCost","defaultPrice","updatedAt","createdById")
SELECT "companyId",'00000000-0000-4000-8000-000000000008','0001','FIX-001','Produto sintético','FIX-001',
  '00000000-0000-4000-8000-000000000007',"id",'STANDARD','UNIT',8.2500,14.9900,CURRENT_TIMESTAMP,
  '00000000-0000-4000-8000-000000000001'
FROM "MeasureUnit" WHERE "companyId"='00000000-0000-4000-8000-000000000003' AND "code"='UN';
INSERT INTO "BranchProduct" ("companyId","productId","branchId","cost","price","updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000008',
   '00000000-0000-4000-8000-000000000004',8.5000,13.9900,CURRENT_TIMESTAMP);
INSERT INTO "ProductPromotion" ("companyId","id","productId","branchId","price","startsAt","endsAt","status","createdById") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000008',
   '00000000-0000-4000-8000-000000000004',12.9900,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '1 day','ACTIVE',
   '00000000-0000-4000-8000-000000000001');
INSERT INTO "ProductPriceHistory" ("id","companyId","productId","branchId","actorId","kind","before","after") VALUES
  ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000008',
   '00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','price','{"value":null}','{"value":"13.9900"}');
INSERT INTO "AuditEvent" ("id","actorId","companyId","branchId","action","entity","entityId","changes") VALUES
  ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003',
   '00000000-0000-4000-8000-000000000004','product.commercial.price','Product','00000000-0000-4000-8000-000000000008','{"kind":"price"}');
COMMIT;
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar o catálogo sintético anterior a fornecedores.'

  $catalog = @'
SELECT jsonb_build_array(
  (SELECT to_jsonb(c) FROM "Category" c),
  (SELECT to_jsonb(p) FROM "Product" p),
  (SELECT to_jsonb(b) FROM "BranchProduct" b),
  (SELECT to_jsonb(p) FROM "ProductPromotion" p),
  (SELECT to_jsonb(p) FROM "ProductPriceHistory" p),
  (SELECT to_jsonb(a) FROM "AuditEvent" a),
  (SELECT jsonb_agg(key ORDER BY key) FROM "Permission"
   WHERE key NOT LIKE 'suppliers.%' AND (key NOT LIKE 'inventory.%' OR key IN ('inventory.read','inventory.manage')))
);
'@
  $catalogBefore = $catalog | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar o catálogo anterior.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261206000400_suppliers') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a migração aditiva de fornecedores.'
  $catalogAfter = $catalog | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar o catálogo após fornecedores.'
  if ($catalogBefore -cne $catalogAfter) { throw 'O complemento alterou dados do catálogo ou as permissões anteriores.' }
  $finalRecords = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir as concessões após fornecedores.'
  if ($before -cne $finalRecords) { throw 'O complemento alterou dados ou concessões existentes.' }
  $count = 'SELECT count(*) FROM "Permission";' | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao contar as permissões finais.'
  if ($count -ne '73') { throw 'Catálogo de permissões final divergente.' }

  @'
INSERT INTO "Supplier" ("companyId","id","code","personType","legalName","document","updatedAt","createdById") VALUES
  ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000012','FORN','COMPANY','Fornecedor fixture',
   '12ABC34501DE35',CURRENT_TIMESTAMP,'00000000-0000-4000-8000-000000000001');
INSERT INTO "SupplierProduct" ("companyId","supplierId","productId","unitId","baseUnitRefId","referenceCost","preferred","updatedAt")
SELECT "companyId",'00000000-0000-4000-8000-000000000012',"id","baseUnitId","baseUnitId",8.11,true,CURRENT_TIMESTAMP
FROM "Product" WHERE "id"='00000000-0000-4000-8000-000000000008';
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar fornecedor sintético anterior ao estoque.'

  $supplierSnapshot = @'
SELECT jsonb_build_array(
  (SELECT to_jsonb(s) FROM "Supplier" s),
  (SELECT to_jsonb(l) FROM "SupplierProduct" l),
  (SELECT jsonb_agg(key ORDER BY key) FROM "Permission"
    WHERE key NOT LIKE 'inventory.%' OR key IN ('inventory.read','inventory.manage'))
);
'@
  $supplierBefore = $supplierSnapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar fornecedores e permissões anteriores.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261206000500_inventory') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar o estoque no banco descartável.'
  $supplierAfter = $supplierSnapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir fornecedores e permissões após o estoque.'
  $stockCatalog = $catalog | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir o catálogo após o estoque.'
  $stockRecords = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir dados organizacionais após o estoque.'
  if ($supplierBefore -cne $supplierAfter -or $catalogBefore -cne $stockCatalog -or $before -cne $stockRecords) {
    throw 'O estoque alterou dados preservados.'
  }
  $stockCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "StockPosition"), (SELECT count(*) FROM "StockMovement"), (SELECT count(*) FROM "StockLocation" WHERE "isDefault");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura inicial do estoque.'
  if ($stockCounts -ne '103|0|0|1') { throw 'Estoque, permissões ou localização padrão divergentes.' }

  @'
BEGIN;
INSERT INTO "StockPosition" ("companyId","branchId","id","productId","baseUnitId","locationId","lotKey")
SELECT p."companyId", l."branchId", '00000000-0000-4000-8000-000000000021', p.id, p."baseUnitId", l.id,
       '00000000-0000-0000-0000-000000000000'
FROM "Product" p JOIN "StockLocation" l USING ("companyId") WHERE l."isDefault";
INSERT INTO "StockOperation" ("companyId","id","key","fingerprint","action","actorId","result")
VALUES ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000022','fixture-inventory',repeat('1',64),
        'initial','00000000-0000-4000-8000-000000000001','{}');
INSERT INTO "StockMovement" ("companyId","branchId","id","positionId","operationId","unitId","type","quantity","factor",
  "baseQuantity","unitCost","totalValue","beforeValue","afterValue","afterAverage","beforeBranch","afterBranch","deltaFree",
  "beforeBalance","afterBalance","revision")
SELECT "companyId","branchId",'00000000-0000-4000-8000-000000000023',id,'00000000-0000-4000-8000-000000000022',
       "baseUnitId",'INITIAL_BALANCE',7,1,7,4,28,0,28,4,0,7,7,0,7,1 FROM "StockPosition";
INSERT INTO "StockValuation" ("companyId","branchId","productId","quantity","average","value")
SELECT "companyId","branchId","productId",7,4,28 FROM "StockPosition";
COMMIT;
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar o estoque anterior à Etapa 07.'
  $customerBaseline = @'
SELECT jsonb_build_array(
  (SELECT to_jsonb(p) FROM "StockPosition" p),
  (SELECT to_jsonb(m) FROM "StockMovement" m),
  (SELECT to_jsonb(v) FROM "StockValuation" v),
  (SELECT to_jsonb(o) FROM "StockOperation" o),
  (SELECT jsonb_agg(key ORDER BY key) FROM "Permission" WHERE key NOT LIKE 'customers.%')
);
'@
  $beforeCustomers = $customerBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base da Etapa 06.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261206000600_customers_credit') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a Etapa 07 descartável.'
  $afterCustomers = $customerBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar o estoque depois da Etapa 07.'
  $afterCustomerRoles = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir os perfis personalizados.'
  $countsAfter = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "Customer"), (SELECT count(*) FROM "CustomerCreditProfile");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura inicial de clientes.'
  if ($beforeCustomers -cne $afterCustomers -or $stockRecords -cne $afterCustomerRoles -or $countsAfter -ne '136|0|0') {
    throw 'A Etapa 07 alterou registros, permissões legadas ou criou cadastros indevidos.'
  }
  @'
INSERT INTO "Customer" ("companyId","id","number","person","name","origin","createdById","updatedAt")
VALUES ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000030',1,'INDIVIDUAL',
        'Cliente fixture','FIXTURE','00000000-0000-4000-8000-000000000001',CURRENT_TIMESTAMP);
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha na preparação do cliente descartável.'
  $posBaseline = @'
SELECT jsonb_build_array(
  (SELECT jsonb_agg(key ORDER BY key) FROM "Permission" WHERE key NOT LIKE 'pos.%'),
  (SELECT to_jsonb(c) FROM "Customer" c),
  (SELECT to_jsonb(p) FROM "StockPosition" p),
  (SELECT to_jsonb(m) FROM "StockMovement" m),
  (SELECT to_jsonb(v) FROM "StockValuation" v)
);
'@
  $beforePos = $posBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base da Etapa 07.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261206000700_pos_sales') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a Etapa 08 descartável.'
  $afterPos = $posBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a base após a Etapa 08.'
  $afterPosRoles = $snapshot | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir perfis depois da Etapa 08.'
  $posCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "PosTerminal"), (SELECT count(*) FROM "PosSale"), (SELECT count(*) FROM "PosCreditObligation");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura do PDV.'
  if ($beforePos -cne $afterPos -or $afterPosRoles -cne $afterCustomerRoles -or $posCounts -ne '173|0|0|0') {
    throw 'A Etapa 08 alterou registros, perfis ou criou operações de PDV indevidas.'
  }
  @'
INSERT INTO "PosTerminal" ("companyId", "branchId", id, number, name, "createdById")
SELECT "companyId", id, '00000000-0000-4000-8000-000000000031', 1, 'Terminal fixture',
       '00000000-0000-4000-8000-000000000001'
FROM "Branch" ORDER BY id LIMIT 1;
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar o terminal legado.'
  $financialBaseline = @'
SELECT jsonb_build_array(
  (SELECT jsonb_agg(key ORDER BY key) FROM "Permission" WHERE key NOT LIKE 'finance.%.%'),
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY r."companyId", r."roleId", r."permissionKey") FROM "RolePermission" r),
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY migration_name) FROM "_prisma_migrations" m
    WHERE migration_name < '20261207000000_financial_foundation'),
  (SELECT to_jsonb(t) FROM "PosTerminal" t),
  (SELECT to_jsonb(c) FROM "Customer" c),
  (SELECT to_jsonb(p) FROM "StockPosition" p),
  (SELECT to_jsonb(m) FROM "StockMovement" m)
);
'@
  $beforeFinancial = $financialBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base legada antes da Etapa 09.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261207000000_financial_foundation') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a Etapa 09 descartável.'
  $afterFinancial = $financialBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base após a Etapa 09.'
  $financialCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), (SELECT count(*) FROM "FinancialJournal"), (SELECT count(*) FROM "FinancialCutover");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura financeira.'
  if ($beforeFinancial -cne $afterFinancial -or $financialCounts -ne '183|9|0|0') {
    throw 'A Etapa 09 alterou registros legados ou criou operações financeiras indevidas.'
  }
  $operationBaseline = $financialBaseline.Replace("WHERE key NOT LIKE 'finance.%.%'", "WHERE key NOT IN ('finance.payables.read','finance.payables.create','finance.receivables.read','finance.receivables.create','finance.payments.request','finance.receipts.request','finance.approvals.manage','finance.approvals.decide','finance.settlements.post','finance.settlements.cancel','finance.settlements.reverse','finance.titles.cancel','finance.reports.read','finance.reports.export')")
  $beforeTitles = $operationBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base antes dos títulos financeiros.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261207000100_financial_titles') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a migração descartável de títulos.'
  $afterTitles = $operationBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a base após os títulos financeiros.'
  $titleCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), (SELECT count(*) FROM "FinancialTitle"), (SELECT count(*) FROM "FinancialSettlement");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura de títulos.'
  if ($beforeTitles -cne $afterTitles -or $titleCounts -ne '197|10|0|0') {
    throw 'A migração de títulos alterou dados, permissões ou histórico legados.'
  }
  $treasuryBaseline = $financialBaseline.Replace("WHERE key NOT LIKE 'finance.%.%'", "WHERE key NOT LIKE 'finance.transfers.%' AND key NOT LIKE 'finance.reconciliation.%'")
  $beforeTreasury = $treasuryBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base antes da tesouraria.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261207000200_financial_treasury') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a migração descartável de tesouraria.'
  $afterTreasury = $treasuryBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a base após a tesouraria.'
  $treasuryCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), (SELECT count(*) FROM "FinancialTransfer"), (SELECT count(*) FROM "FinancialEvidence"), (SELECT count(*) FROM "FinancialMatch");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura de tesouraria.'
  if ($beforeTreasury -cne $afterTreasury -or $treasuryCounts -ne '205|11|0|0|0') {
    throw 'A migração de tesouraria alterou dados, permissões ou histórico legados.'
  }
  @'
BEGIN;
INSERT INTO "FinancialCutover" ("companyId","cutoverDate")
VALUES ('00000000-0000-4000-8000-000000000003','2025-01-01');
INSERT INTO "FinancialCategory" ("companyId",id,code,name,nature,postable) VALUES
 ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000040','A','Clientes','ASSET',true),
 ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000041','R','Receitas','REVENUE',true);
INSERT INTO "FinancialJournal" ("companyId","branchId",id,"actorId","competenceDate",description)
SELECT "companyId",id,'00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000000001','2025-01-01','Título legado'
FROM "Branch" WHERE "companyId"='00000000-0000-4000-8000-000000000003' ORDER BY id LIMIT 1;
INSERT INTO "FinancialLine" ("companyId","branchId","journalId","number","categoryId",side,amount)
SELECT j."companyId",j."branchId",j.id,x.n,x.category::uuid,x.side::"FinancialSide",10.00
FROM "FinancialJournal" j CROSS JOIN (VALUES
 (1,'00000000-0000-4000-8000-000000000040','DEBIT'),
 (2,'00000000-0000-4000-8000-000000000041','CREDIT')) x(n,category,side);
UPDATE "FinancialJournal" SET sealed=true WHERE id='00000000-0000-4000-8000-000000000042';
INSERT INTO "FinancialTitle" ("companyId","branchId",id,kind,"customerId",reference,description,amount,"controlCategoryId","journalId")
SELECT "companyId","branchId",'00000000-0000-4000-8000-000000000043','RECEIVABLE','00000000-0000-4000-8000-000000000030',
 'LEGADO-FIN','Título legado',10.00,'00000000-0000-4000-8000-000000000040',id
FROM "FinancialJournal" WHERE id='00000000-0000-4000-8000-000000000042';
INSERT INTO "FinancialInstallment" ("companyId","branchId","titleId","number","dueDate",principal)
SELECT "companyId","branchId",id,1,'2025-02-01',10.00 FROM "FinancialTitle" WHERE reference='LEGADO-FIN';
COMMIT;
'@ | docker exec -i $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao preparar um título financeiro legado.'
  $posFinanceBaseline = $financialBaseline.Replace("WHERE key NOT LIKE 'finance.%.%'", "WHERE key NOT LIKE 'finance.pos.%' AND key NOT LIKE 'finance.external.%'") + @'
SELECT jsonb_build_array(
  (SELECT to_jsonb(t) - 'posCreditSaleId' FROM "FinancialTitle" t WHERE reference='LEGADO-FIN'),
  (SELECT to_jsonb(i) FROM "FinancialInstallment" i WHERE "titleId"='00000000-0000-4000-8000-000000000043'),
  (SELECT to_jsonb(j) FROM "FinancialJournal" j WHERE id='00000000-0000-4000-8000-000000000042'),
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY "number") FROM "FinancialLine" l WHERE "journalId"='00000000-0000-4000-8000-000000000042')
);
'@
  $beforePosFinance = $posFinanceBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base anterior à integração financeira.'
  Copy-Item -LiteralPath (Join-Path $migrationRoot '20261207000300_financial_pos') -Destination $legacy -Recurse
  corepack yarn workspace @erp-system/backend exec prisma migrate deploy --config $config
  Assert-Exit 'Falha ao aplicar a migração descartável da integração financeira.'
  $afterPosFinance = $posFinanceBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a base após a integração financeira.'
  $posFinanceCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), (SELECT count(*) FROM "FinancialPosConfiguration"), (SELECT count(*) FROM "FinancialPosEvent"), (SELECT count(*) FROM "FinancialExternalReceivable");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura de integração financeira.'
  if (($beforePosFinance -join "`n") -cne ($afterPosFinance -join "`n") -or $posFinanceCounts -ne '212|12|0|0|0') {
    throw 'A integração financeira alterou registros legados ou ativou filiais durante o upgrade.'
  }
  $completionBaseline = $posFinanceBaseline.Replace("WHERE key NOT LIKE 'finance.pos.%' AND key NOT LIKE 'finance.external.%'", "WHERE key NOT IN ('finance.pos.opening.import','finance.credit_refunds.pay','finance.credit_refunds.reverse','finance.credit_refunds.reclassify','finance.external.offset')")
  $beforeCompletion = $completionBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao capturar a base antes da nova carga financeira.'
  corepack yarn workspace @erp-system/backend db:migrate:deploy
  Assert-Exit 'Falha ao aplicar a migração descartável de conclusão.'
  $afterCompletion = $completionBaseline | docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a base depois da nova carga financeira.'
  $completionCounts = 'SELECT (SELECT count(*) FROM "Permission"), (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), (SELECT count(*) FROM "FinancialPosConfiguration"), (SELECT count(*) FROM "FinancialPosBackfill"), (SELECT count(*) FROM "FinancialOpeningItem");' |
    docker exec -i $container psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d erp_stage05_upgrade
  Assert-Exit 'Falha ao conferir a estrutura de carga e compensação.'
  if (($beforeCompletion -join "`n") -cne ($afterCompletion -join "`n") -or $completionCounts -ne '217|13|0|0|0') {
    throw 'A migração de conclusão alterou registros legados ou preparou filiais durante o upgrade.'
  }
  corepack yarn workspace @erp-system/backend exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
  Assert-Exit 'Schema Prisma divergente após o upgrade.'
  Write-Output 'Upgrade validado: dados, perfis, histórico e permissões legados preservados. Treze migrações, 217 permissões e nenhuma filial ativada pelo upgrade.'
} finally {
  if ($started) { docker stop $container | Out-Null }
  $env:DATABASE_URL = $previousUrl
  $env:POSTGRES_PASSWORD = $previousPassword
  Pop-Location
}
