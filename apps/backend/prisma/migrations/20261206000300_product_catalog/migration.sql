BEGIN;

-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('STANDARD', 'OWN_PRODUCTION', 'KIT', 'PACKAGING');

-- CreateEnum
CREATE TYPE "SellingMode" AS ENUM ('UNIT', 'WEIGHT', 'FRACTIONAL');

-- CreateEnum
CREATE TYPE "UnitDimension" AS ENUM ('COUNT', 'MASS', 'VOLUME', 'LENGTH', 'PACKAGING');

-- CreateEnum
CREATE TYPE "ProductIdentifierKind" AS ENUM ('GTIN', 'PACKAGE');

-- CreateEnum
CREATE TYPE "PromotionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CANCELLED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "timeZone" VARCHAR(80) NOT NULL DEFAULT 'America/Sao_Paulo';

-- CreateTable
CREATE TABLE "Category" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "parentId" UUID,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "Brand" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "key" VARCHAR(160) NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "MeasureUnit" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "dimension" "UnitDimension" NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeasureUnit_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "Product" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "internalCode" VARCHAR(40) NOT NULL,
    "sku" VARCHAR(60) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(4000),
    "posDescription" VARCHAR(80) NOT NULL,
    "categoryId" UUID NOT NULL,
    "subcategoryId" UUID,
    "brandId" UUID,
    "baseUnitId" UUID NOT NULL,
    "kind" "ProductKind" NOT NULL,
    "sellingMode" "SellingMode" NOT NULL,
    "imageRef" VARCHAR(500),
    "supplierRef" VARCHAR(80),
    "trackStock" BOOLEAN NOT NULL DEFAULT true,
    "trackLots" BOOLEAN NOT NULL DEFAULT false,
    "trackExpiry" BOOLEAN NOT NULL DEFAULT false,
    "defaultCost" DECIMAL(18,4),
    "defaultPrice" DECIMAL(18,4),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "ProductConversion" (
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "factor" DECIMAL(20,6) NOT NULL,

    CONSTRAINT "ProductConversion_pkey" PRIMARY KEY ("companyId","productId","unitId")
);

-- CreateTable
CREATE TABLE "ProductIdentifier" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "kind" "ProductIdentifierKind" NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "unitId" UUID,

    CONSTRAINT "ProductIdentifier_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "BranchProduct" (
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "cost" DECIMAL(18,4),
    "price" DECIMAL(18,4),
    "minStock" DECIMAL(20,6),
    "maxStock" DECIMAL(20,6),
    "location" VARCHAR(160),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchProduct_pkey" PRIMARY KEY ("companyId","productId","branchId")
);

-- CreateTable
CREATE TABLE "ProductPromotion" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "PromotionStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "ProductPromotion_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "ProductPriceHistory" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "branchId" UUID,
    "actorId" UUID NOT NULL,
    "kind" VARCHAR(48) NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "reason" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductPriceHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductFiscal" (
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "ncm" VARCHAR(8),
    "cest" VARCHAR(7),
    "origin" CHAR(1),
    "gtin" VARCHAR(14),
    "cst" CHAR(2),
    "csosn" CHAR(3),
    "taxProfile" VARCHAR(80),
    "commercialUnitId" UUID,
    "taxableUnitId" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductFiscal_pkey" PRIMARY KEY ("companyId","productId")
);

-- CreateTable
CREATE TABLE "ProductImport" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "rows" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "imported" INTEGER,

    CONSTRAINT "ProductImport_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateIndex
CREATE INDEX "Category_companyId_parentId_idx" ON "Category"("companyId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "Category_companyId_code_key" ON "Category"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Brand_companyId_key_key" ON "Brand"("companyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "MeasureUnit_companyId_code_key" ON "MeasureUnit"("companyId", "code");

-- CreateIndex
CREATE INDEX "Product_companyId_name_id_idx" ON "Product"("companyId", "name", "id");

-- CreateIndex
CREATE INDEX "Product_companyId_disabledAt_categoryId_idx" ON "Product"("companyId", "disabledAt", "categoryId");

-- CreateIndex
CREATE INDEX "Product_companyId_subcategoryId_idx" ON "Product"("companyId", "subcategoryId");

-- CreateIndex
CREATE INDEX "Product_companyId_brandId_idx" ON "Product"("companyId", "brandId");

-- CreateIndex
CREATE INDEX "Product_companyId_baseUnitId_idx" ON "Product"("companyId", "baseUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "Product_companyId_internalCode_key" ON "Product"("companyId", "internalCode");

-- CreateIndex
CREATE UNIQUE INDEX "Product_companyId_sku_key" ON "Product"("companyId", "sku");

-- CreateIndex
CREATE INDEX "ProductConversion_companyId_unitId_idx" ON "ProductConversion"("companyId", "unitId");

-- CreateIndex
CREATE INDEX "ProductIdentifier_companyId_productId_unitId_idx" ON "ProductIdentifier"("companyId", "productId", "unitId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductIdentifier_companyId_kind_key_key" ON "ProductIdentifier"("companyId", "kind", "key");

-- CreateIndex
CREATE INDEX "BranchProduct_companyId_branchId_productId_idx" ON "BranchProduct"("companyId", "branchId", "productId");

-- CreateIndex
CREATE INDEX "ProductPromotion_companyId_productId_branchId_status_starts_idx" ON "ProductPromotion"("companyId", "productId", "branchId", "status", "startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "ProductPriceHistory_companyId_productId_branchId_createdAt__idx" ON "ProductPriceHistory"("companyId", "productId", "branchId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProductImport_companyId_fingerprint_key" ON "ProductImport"("companyId", "fingerprint");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_companyId_parentId_fkey" FOREIGN KEY ("companyId", "parentId") REFERENCES "Category"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Brand" ADD CONSTRAINT "Brand_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeasureUnit" ADD CONSTRAINT "MeasureUnit_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "Category"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_subcategoryId_fkey" FOREIGN KEY ("companyId", "subcategoryId") REFERENCES "Category"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_brandId_fkey" FOREIGN KEY ("companyId", "brandId") REFERENCES "Brand"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_baseUnitId_fkey" FOREIGN KEY ("companyId", "baseUnitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductConversion" ADD CONSTRAINT "ProductConversion_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductConversion" ADD CONSTRAINT "ProductConversion_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductIdentifier" ADD CONSTRAINT "ProductIdentifier_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductIdentifier" ADD CONSTRAINT "ProductIdentifier_companyId_productId_unitId_fkey" FOREIGN KEY ("companyId", "productId", "unitId") REFERENCES "ProductConversion"("companyId", "productId", "unitId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchProduct" ADD CONSTRAINT "BranchProduct_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchProduct" ADD CONSTRAINT "BranchProduct_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_companyId_productId_branchId_fkey" FOREIGN KEY ("companyId", "productId", "branchId") REFERENCES "BranchProduct"("companyId", "productId", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPriceHistory" ADD CONSTRAINT "ProductPriceHistory_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPriceHistory" ADD CONSTRAINT "ProductPriceHistory_companyId_productId_branchId_fkey" FOREIGN KEY ("companyId", "productId", "branchId") REFERENCES "BranchProduct"("companyId", "productId", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPriceHistory" ADD CONSTRAINT "ProductPriceHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductFiscal" ADD CONSTRAINT "ProductFiscal_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductFiscal" ADD CONSTRAINT "ProductFiscal_companyId_commercialUnitId_fkey" FOREIGN KEY ("companyId", "commercialUnitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductFiscal" ADD CONSTRAINT "ProductFiscal_companyId_taxableUnitId_fkey" FOREIGN KEY ("companyId", "taxableUnitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restrições de domínio e escrita concorrente não expressas no schema Prisma.
ALTER TABLE "Category" ADD CONSTRAINT "Category_not_self_parent"
    CHECK ("parentId" IS DISTINCT FROM "id");
ALTER TABLE "Product" ADD CONSTRAINT "Product_default_prices_nonnegative"
    CHECK ("defaultCost" >= 0 AND "defaultCost" <> 'NaN'::numeric AND
           "defaultPrice" >= 0 AND "defaultPrice" <> 'NaN'::numeric);
ALTER TABLE "ProductConversion" ADD CONSTRAINT "ProductConversion_positive"
    CHECK ("factor" > 0 AND "factor" <> 'NaN'::numeric);
ALTER TABLE "ProductIdentifier" ADD CONSTRAINT "ProductIdentifier_format"
    CHECK (("kind" = 'GTIN' AND "code" ~ '^([0-9]{8}|[0-9]{12,14})$'
           AND "code" !~ '^0+$' AND "key" = lpad("code", 14, '0'))
        OR ("kind" = 'PACKAGE' AND "unitId" IS NOT NULL AND "code" = "key" AND "code" ~ '^[A-Z][A-Z0-9_.-]{0,59}$'));
ALTER TABLE "BranchProduct" ADD CONSTRAINT "BranchProduct_amounts_valid"
    CHECK (("cost" IS NULL OR ("cost" >= 0 AND "cost" <> 'NaN'::numeric))
        AND ("price" IS NULL OR ("price" >= 0 AND "price" <> 'NaN'::numeric))
        AND ("minStock" IS NULL OR ("minStock" >= 0 AND "minStock" <> 'NaN'::numeric))
        AND ("maxStock" IS NULL OR ("maxStock" >= 0 AND "maxStock" <> 'NaN'::numeric))
        AND ("minStock" IS NULL OR "maxStock" IS NULL OR "minStock" <= "maxStock"));
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_valid"
    CHECK ("startsAt" < "endsAt" AND "price" >= 0 AND "price" <> 'NaN'::numeric);
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_active_window_exclusion"
    EXCLUDE USING gist ("companyId" WITH =, "productId" WITH =, "branchId" WITH =,
        tstzrange("startsAt", "endsAt", '[)') WITH &&) WHERE ("status" = 'ACTIVE');

CREATE TRIGGER "ProductPriceHistory_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "ProductPriceHistory"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

INSERT INTO "Permission" ("key") VALUES
    ('products.deactivate'),
    ('products.cost.read'),
    ('products.cost.update'),
    ('products.price.read'),
    ('products.price.update'),
    ('products.price.below_cost'),
    ('products.margin.read'),
    ('products.promotion.manage'),
    ('products.import'),
    ('products.export'),
    ('products.history.read'),
    ('products.fiscal.read'),
    ('products.fiscal.update'),
    ('categories.read'),
    ('categories.manage'),
    ('brands.read'),
    ('brands.manage'),
    ('units.read'),
    ('units.manage');

-- Cada empresa recebe as unidades de referência, sem alterar papéis ou vínculos existentes.
INSERT INTO "MeasureUnit" ("companyId", "id", "code", "name", "dimension", "updatedAt")
SELECT c."id", gen_random_uuid(), u.code, u.name, u.dimension::"UnitDimension", CURRENT_TIMESTAMP
FROM "Company" c CROSS JOIN (VALUES
    ('UN', 'Unidade', 'COUNT'), ('KG', 'Quilograma', 'MASS'), ('G', 'Grama', 'MASS'),
    ('L', 'Litro', 'VOLUME'), ('ML', 'Mililitro', 'VOLUME'), ('CX', 'Caixa', 'PACKAGING'),
    ('PCT', 'Pacote', 'PACKAGING'), ('FD', 'Fardo', 'PACKAGING'), ('DZ', 'Dúzia', 'PACKAGING'),
    ('M', 'Metro', 'LENGTH')
) AS u(code, name, dimension);

COMMIT;
