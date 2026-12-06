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
  corepack yarn workspace @erp-system/backend db:migrate:deploy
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
  corepack yarn workspace @erp-system/backend exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
  Assert-Exit 'Schema Prisma divergente após o upgrade.'
  Write-Output 'Upgrade validado: organização, perfil personalizado, catálogo, fornecedor, estoque e cliente preservados. 173 permissões e nenhuma operação de PDV criada.'
} finally {
  if ($started) { docker stop $container | Out-Null }
  $env:DATABASE_URL = $previousUrl
  $env:POSTGRES_PASSWORD = $previousPassword
  Pop-Location
}
