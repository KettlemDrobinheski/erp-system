BEGIN;

-- CreateEnum
CREATE TYPE "SupplierPersonType" AS ENUM ('INDIVIDUAL', 'COMPANY');

-- CreateEnum
CREATE TYPE "SupplierWeekday" AS ENUM ('MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN');

-- CreateEnum
CREATE TYPE "SupplierHistoryKind" AS ENUM ('REGISTRATION', 'CONTACT', 'PRODUCT', 'COST', 'COMMERCIAL');

-- CreateTable
CREATE TABLE "Supplier" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "personType" "SupplierPersonType" NOT NULL,
    "legalName" VARCHAR(160) NOT NULL,
    "tradeName" VARCHAR(160),
    "document" VARCHAR(14) NOT NULL,
    "stateRegistration" VARCHAR(20),
    "phone" VARCHAR(16),
    "whatsapp" VARCHAR(16),
    "email" VARCHAR(254),
    "address" VARCHAR(200),
    "postalCode" VARCHAR(8),
    "addressNumber" VARCHAR(20),
    "addressExtra" VARCHAR(100),
    "district" VARCHAR(100),
    "city" VARCHAR(100),
    "state" CHAR(2),
    "notes" VARCHAR(1000),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "SupplierContact" (
    "companyId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "position" VARCHAR(100),
    "phone" VARCHAR(16),
    "whatsapp" VARCHAR(16),
    "email" VARCHAR(254),
    "notes" VARCHAR(1000),
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierContact_pkey" PRIMARY KEY ("companyId","supplierId","id")
);

-- CreateTable
CREATE TABLE "SupplierCommercial" (
    "companyId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "leadDays" INTEGER,
    "minimumOrder" DECIMAL(18,4),
    "paymentDays" INTEGER,
    "paymentTerms" VARCHAR(300),
    "deliveryDays" "SupplierWeekday"[] DEFAULT ARRAY[]::"SupplierWeekday"[],
    "commercialNotes" VARCHAR(1000),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierCommercial_pkey" PRIMARY KEY ("companyId","supplierId")
);

-- CreateTable
CREATE TABLE "SupplierBranch" (
    "companyId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "canPurchase" BOOLEAN NOT NULL DEFAULT false,
    "leadDays" INTEGER,
    "minimumOrder" DECIMAL(18,4),
    "paymentDays" INTEGER,
    "paymentTerms" VARCHAR(300),
    "deliveryDays" "SupplierWeekday"[] DEFAULT ARRAY[]::"SupplierWeekday"[],
    "inheritDeliveryDays" BOOLEAN NOT NULL DEFAULT true,
    "commercialNotes" VARCHAR(1000),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierBranch_pkey" PRIMARY KEY ("companyId","supplierId","branchId")
);

-- CreateTable
CREATE TABLE "SupplierProduct" (
    "companyId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "supplierCode" VARCHAR(80),
    "unitId" UUID NOT NULL,
    "baseUnitRefId" UUID,
    "conversionUnitId" UUID,
    "referenceCost" DECIMAL(18,4),
    "minimumQuantity" DECIMAL(20,6),
    "leadDays" INTEGER,
    "preferred" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierProduct_pkey" PRIMARY KEY ("companyId","supplierId","productId")
);

-- CreateTable
CREATE TABLE "SupplierHistory" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "branchId" UUID,
    "productId" UUID,
    "actorId" UUID NOT NULL,
    "kind" "SupplierHistoryKind" NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Supplier_companyId_disabledAt_legalName_id_idx" ON "Supplier"("companyId", "disabledAt", "legalName", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_companyId_code_key" ON "Supplier"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_companyId_document_key" ON "Supplier"("companyId", "document");

-- CreateIndex
CREATE INDEX "SupplierContact_companyId_supplierId_disabledAt_name_idx" ON "SupplierContact"("companyId", "supplierId", "disabledAt", "name");

-- CreateIndex
CREATE INDEX "SupplierBranch_companyId_branchId_idx" ON "SupplierBranch"("companyId", "branchId");

-- CreateIndex
CREATE INDEX "SupplierProduct_companyId_productId_disabledAt_idx" ON "SupplierProduct"("companyId", "productId", "disabledAt");

-- CreateIndex
CREATE INDEX "SupplierProduct_companyId_unitId_idx" ON "SupplierProduct"("companyId", "unitId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierProduct_companyId_supplierId_supplierCode_key" ON "SupplierProduct"("companyId", "supplierId", "supplierCode");

-- CreateIndex
CREATE INDEX "SupplierHistory_companyId_supplierId_branchId_createdAt_id_idx" ON "SupplierHistory"("companyId", "supplierId", "branchId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "SupplierHistory_companyId_supplierId_productId_idx" ON "SupplierHistory"("companyId", "supplierId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "Product_companyId_id_baseUnitId_key" ON "Product"("companyId", "id", "baseUnitId");

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCommercial" ADD CONSTRAINT "SupplierCommercial_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBranch" ADD CONSTRAINT "SupplierBranch_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBranch" ADD CONSTRAINT "SupplierBranch_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_companyId_productId_baseUnitRefId_fkey" FOREIGN KEY ("companyId", "productId", "baseUnitRefId") REFERENCES "Product"("companyId", "id", "baseUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_companyId_productId_conversionUnitId_fkey" FOREIGN KEY ("companyId", "productId", "conversionUnitId") REFERENCES "ProductConversion"("companyId", "productId", "unitId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierHistory" ADD CONSTRAINT "SupplierHistory_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierHistory" ADD CONSTRAINT "SupplierHistory_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierHistory" ADD CONSTRAINT "SupplierHistory_companyId_supplierId_productId_fkey" FOREIGN KEY ("companyId", "supplierId", "productId") REFERENCES "SupplierProduct"("companyId", "supplierId", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierHistory" ADD CONSTRAINT "SupplierHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_document_shape"
    CHECK (("personType" = 'INDIVIDUAL' AND "document" ~ '^[0-9]{11}$')
        OR ("personType" = 'COMPANY' AND "document" ~ '^[A-Z0-9]{12}[0-9]{2}$'));
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_code_shape"
    CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_.-]{0,39}$');
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_postal_code_shape"
    CHECK ("postalCode" ~ '^[0-9]{8}$');

ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_primary_active"
    CHECK (NOT "primary" OR "disabledAt" IS NULL);
CREATE UNIQUE INDEX "SupplierContact_one_active_primary"
    ON "SupplierContact" ("companyId", "supplierId") WHERE "primary" AND "disabledAt" IS NULL;

ALTER TABLE "SupplierCommercial" ADD CONSTRAINT "SupplierCommercial_valid_terms"
    CHECK (("leadDays" BETWEEN 0 AND 3650) AND ("paymentDays" BETWEEN 0 AND 3650)
        AND ("minimumOrder" >= 0 AND "minimumOrder" <> 'NaN'::numeric));

ALTER TABLE "SupplierBranch" ADD CONSTRAINT "SupplierBranch_valid_terms"
    CHECK (("leadDays" BETWEEN 0 AND 3650) AND ("paymentDays" BETWEEN 0 AND 3650)
        AND ("minimumOrder" >= 0 AND "minimumOrder" <> 'NaN'::numeric));
ALTER TABLE "SupplierBranch" ADD CONSTRAINT "SupplierBranch_delivery_days_consistent"
    CHECK (NOT "inheritDeliveryDays" OR cardinality("deliveryDays") = 0);

ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_unit_source"
    CHECK (("baseUnitRefId" IS NOT NULL AND "baseUnitRefId" = "unitId" AND "conversionUnitId" IS NULL)
        OR ("baseUnitRefId" IS NULL AND "conversionUnitId" IS NOT NULL AND "conversionUnitId" = "unitId"));
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_valid_terms"
    CHECK (("leadDays" BETWEEN 0 AND 3650)
        AND ("referenceCost" >= 0 AND "referenceCost" <> 'NaN'::numeric)
        AND ("minimumQuantity" > 0 AND "minimumQuantity" <> 'NaN'::numeric));
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_preferred_active"
    CHECK (NOT "preferred" OR "disabledAt" IS NULL);
CREATE UNIQUE INDEX "SupplierProduct_one_active_preferred"
    ON "SupplierProduct" ("companyId", "productId") WHERE "preferred" AND "disabledAt" IS NULL;

CREATE TRIGGER "SupplierHistory_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "SupplierHistory"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

-- Registrar novas chaves sem alterar as permissões atribuídas aos papéis existentes.
INSERT INTO "Permission" ("key") VALUES
    ('suppliers.read'),
    ('suppliers.create'),
    ('suppliers.update'),
    ('suppliers.deactivate'),
    ('suppliers.contacts.manage'),
    ('suppliers.products.read'),
    ('suppliers.products.manage'),
    ('suppliers.cost.read'),
    ('suppliers.cost.update'),
    ('suppliers.commercial.read'),
    ('suppliers.commercial.manage'),
    ('suppliers.history.read');

COMMIT;
