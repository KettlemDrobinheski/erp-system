-- CreateEnum
CREATE TYPE "StockLocationKind" AS ENUM ('GENERAL', 'SALES', 'WAREHOUSE', 'COLD_STORAGE', 'PRODUCTION', 'CHECKING', 'QUARANTINE', 'RETURNS');

-- CreateEnum
CREATE TYPE "StockNegativeMode" AS ENUM ('STRICT', 'CONTROLLED', 'FLEXIBLE');

-- CreateEnum
CREATE TYPE "StockMovementKind" AS ENUM ('INITIAL_BALANCE', 'MANUAL_ENTRY', 'MANUAL_EXIT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'LOSS', 'DAMAGE', 'EXPIRED', 'INTERNAL_CONSUMPTION', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_RETURN', 'TRANSFER_LOSS', 'LOCATION_TRANSFER', 'REVERSAL', 'HOLD', 'RELEASE', 'TRANSFER_RELEASE', 'PURCHASE_RECEIPT', 'SALE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'PRODUCTION_INPUT', 'PRODUCTION_OUTPUT');

-- CreateEnum
CREATE TYPE "StockHoldKind" AS ENUM ('RESERVED', 'BLOCKED', 'CHECKING');

-- CreateEnum
CREATE TYPE "StockCountState" AS ENUM ('DRAFT', 'COUNTING', 'REVIEW', 'APPROVAL', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockAdjustmentState" AS ENUM ('PENDING', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockTransferState" AS ENUM ('DRAFT', 'REQUESTED', 'APPROVED', 'SEPARATING', 'IN_TRANSIT', 'PARTIAL', 'RECEIVED', 'DIVERGENT', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "StockPolicy" (
    "companyId" UUID NOT NULL,
    "negativeMode" "StockNegativeMode" NOT NULL DEFAULT 'STRICT',
    "expiryWarningDays" INTEGER NOT NULL DEFAULT 30,
    "separateApproval" BOOLEAN NOT NULL DEFAULT false,
    "adjustmentApproval" BOOLEAN NOT NULL DEFAULT true,
    "adjustmentAutoLimit" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "secondCountThreshold" DECIMAL(20,6),
    "transferApproval" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockPolicy_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "StockProductPolicy" (
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "allowNegative" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StockProductPolicy_pkey" PRIMARY KEY ("companyId","productId")
);

-- CreateTable
CREATE TABLE "StockLocation" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "kind" "StockLocationKind" NOT NULL DEFAULT 'GENERAL',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMPTZ(3),
    "lockedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StockLocation_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockLot" (
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "madeOn" DATE,
    "expiresOn" DATE,
    "source" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockLot_pkey" PRIMARY KEY ("companyId","productId","id")
);

-- CreateTable
CREATE TABLE "StockPosition" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "baseUnitId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "lotKey" UUID NOT NULL,
    "lotId" UUID,
    "free" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "blocked" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "checking" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StockPosition_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockValuation" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "average" DECIMAL(24,8),
    "value" DECIMAL(36,8),

    CONSTRAINT "StockValuation_pkey" PRIMARY KEY ("companyId","branchId","productId")
);

-- CreateTable
CREATE TABLE "StockOperation" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "actorId" UUID NOT NULL,
    "supplierId" UUID,
    "reference" VARCHAR(150),
    "originId" UUID,
    "justification" VARCHAR(500),
    "result" JSONB,
    "input" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockOperation_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "positionId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "type" "StockMovementKind" NOT NULL,
    "reason" VARCHAR(50),
    "quantity" DECIMAL(20,6) NOT NULL,
    "factor" DECIMAL(20,6) NOT NULL,
    "baseQuantity" DECIMAL(20,6) NOT NULL,
    "unitCost" DECIMAL(24,8),
    "totalValue" DECIMAL(36,8),
    "beforeAverage" DECIMAL(24,8),
    "afterAverage" DECIMAL(24,8),
    "beforeValue" DECIMAL(36,8),
    "afterValue" DECIMAL(36,8),
    "beforeBranch" DECIMAL(20,6) NOT NULL,
    "afterBranch" DECIMAL(20,6) NOT NULL,
    "deltaFree" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "deltaReserved" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "deltaBlocked" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "deltaChecking" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "deltaTransit" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "beforeBalance" DECIMAL(20,6) NOT NULL,
    "afterBalance" DECIMAL(20,6) NOT NULL,
    "revision" INTEGER NOT NULL,
    "transferItemId" UUID,
    "reversalOfId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockHold" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "positionId" UUID NOT NULL,
    "kind" "StockHoldKind" NOT NULL,
    "original" DECIMAL(20,6) NOT NULL,
    "remaining" DECIMAL(20,6) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockHold_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "positionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "approverId" UUID,
    "delta" DECIMAL(20,6) NOT NULL,
    "reason" VARCHAR(80) NOT NULL,
    "justification" VARCHAR(500) NOT NULL,
    "state" "StockAdjustmentState" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockCount" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "locationId" UUID,
    "productId" UUID,
    "categoryId" UUID,
    "lotId" UUID,
    "actorId" UUID NOT NULL,
    "approverId" UUID,
    "state" "StockCountState" NOT NULL DEFAULT 'DRAFT',
    "strictBlind" BOOLEAN NOT NULL DEFAULT false,
    "counterIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "blind" BOOLEAN NOT NULL DEFAULT false,
    "lockLocation" BOOLEAN NOT NULL DEFAULT false,
    "justification" VARCHAR(500),
    "startedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockCount_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "StockCountLine" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "countId" UUID NOT NULL,
    "positionId" UUID NOT NULL,
    "reference" DECIMAL(20,6) NOT NULL,
    "revision" INTEGER NOT NULL,
    "referenceAt" TIMESTAMPTZ(3) NOT NULL,
    "first" DECIMAL(20,6),
    "firstBy" UUID,
    "firstAt" TIMESTAMPTZ(3),
    "second" DECIMAL(20,6),
    "secondBy" UUID,
    "secondAt" TIMESTAMPTZ(3),
    "appliedDelta" DECIMAL(20,6),

    CONSTRAINT "StockCountLine_pkey" PRIMARY KEY ("companyId","branchId","countId","positionId")
);

-- CreateTable
CREATE TABLE "StockTransfer" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sourceBranchId" UUID NOT NULL,
    "targetBranchId" UUID NOT NULL,
    "number" BIGINT NOT NULL,
    "requestedAt" TIMESTAMPTZ(3),
    "receivedAt" TIMESTAMPTZ(3),
    "actorId" UUID NOT NULL,
    "approverId" UUID,
    "state" "StockTransferState" NOT NULL DEFAULT 'DRAFT',
    "justification" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatchedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "StockTransferItem" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "transferId" UUID NOT NULL,
    "sourceBranchId" UUID NOT NULL,
    "targetBranchId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "targetId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "lotKey" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "sent" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "received" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "confirmed" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "returned" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "lost" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "cost" DECIMAL(24,8),
    "divergent" DECIMAL(20,6) NOT NULL DEFAULT 0,

    CONSTRAINT "StockTransferItem_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockLocation_companyId_branchId_code_key" ON "StockLocation"("companyId", "branchId", "code");

-- CreateIndex
CREATE INDEX "StockLot_companyId_expiresOn_idx" ON "StockLot"("companyId", "expiresOn");

-- CreateIndex
CREATE UNIQUE INDEX "StockLot_companyId_productId_code_key" ON "StockLot"("companyId", "productId", "code");

-- CreateIndex
CREATE INDEX "StockPosition_companyId_productId_lotId_idx" ON "StockPosition"("companyId", "productId", "lotId");

-- CreateIndex
CREATE UNIQUE INDEX "StockPosition_companyId_branchId_productId_locationId_lotKe_key" ON "StockPosition"("companyId", "branchId", "productId", "locationId", "lotKey");

-- CreateIndex
CREATE UNIQUE INDEX "StockPosition_companyId_branchId_id_productId_lotKey_key" ON "StockPosition"("companyId", "branchId", "id", "productId", "lotKey");

-- CreateIndex
CREATE UNIQUE INDEX "StockOperation_companyId_key_key" ON "StockOperation"("companyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_sequence_key" ON "StockMovement"("sequence");

-- CreateIndex
CREATE INDEX "StockMovement_companyId_branchId_createdAt_id_idx" ON "StockMovement"("companyId", "branchId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "StockMovement_companyId_operationId_idx" ON "StockMovement"("companyId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_companyId_branchId_positionId_revision_key" ON "StockMovement"("companyId", "branchId", "positionId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_companyId_branchId_reversalOfId_key" ON "StockMovement"("companyId", "branchId", "reversalOfId");

-- CreateIndex
CREATE INDEX "StockHold_companyId_branchId_positionId_idx" ON "StockHold"("companyId", "branchId", "positionId");

-- CreateIndex
CREATE INDEX "StockAdjustment_companyId_branchId_state_createdAt_idx" ON "StockAdjustment"("companyId", "branchId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "StockCount_companyId_branchId_state_strictBlind_idx" ON "StockCount"("companyId", "branchId", "state", "strictBlind");

-- CreateIndex
CREATE INDEX "StockCount_companyId_branchId_state_createdAt_idx" ON "StockCount"("companyId", "branchId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockTransfer_companyId_number_key" ON "StockTransfer"("companyId", "number");

-- CreateIndex
CREATE INDEX "StockTransfer_companyId_sourceBranchId_state_createdAt_idx" ON "StockTransfer"("companyId", "sourceBranchId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "StockTransfer_companyId_targetBranchId_state_createdAt_idx" ON "StockTransfer"("companyId", "targetBranchId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockTransfer_companyId_id_sourceBranchId_targetBranchId_key" ON "StockTransfer"("companyId", "id", "sourceBranchId", "targetBranchId");

-- CreateIndex
CREATE INDEX "StockTransferItem_companyId_targetBranchId_targetId_idx" ON "StockTransferItem"("companyId", "targetBranchId", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "StockTransferItem_companyId_transferId_sourceId_targetId_key" ON "StockTransferItem"("companyId", "transferId", "sourceId", "targetId");

-- AddForeignKey
ALTER TABLE "StockPolicy" ADD CONSTRAINT "StockPolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockProductPolicy" ADD CONSTRAINT "StockProductPolicy_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLocation" ADD CONSTRAINT "StockLocation_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLocation" ADD CONSTRAINT "StockLocation_companyId_branchId_lockedById_fkey" FOREIGN KEY ("companyId", "branchId", "lockedById") REFERENCES "StockCount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLot" ADD CONSTRAINT "StockLot_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockPosition" ADD CONSTRAINT "StockPosition_companyId_productId_baseUnitId_fkey" FOREIGN KEY ("companyId", "productId", "baseUnitId") REFERENCES "Product"("companyId", "id", "baseUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockPosition" ADD CONSTRAINT "StockPosition_companyId_branchId_locationId_fkey" FOREIGN KEY ("companyId", "branchId", "locationId") REFERENCES "StockLocation"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockPosition" ADD CONSTRAINT "StockPosition_companyId_productId_lotId_fkey" FOREIGN KEY ("companyId", "productId", "lotId") REFERENCES "StockLot"("companyId", "productId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockValuation" ADD CONSTRAINT "StockValuation_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockValuation" ADD CONSTRAINT "StockValuation_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockOperation" ADD CONSTRAINT "StockOperation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockOperation" ADD CONSTRAINT "StockOperation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockOperation" ADD CONSTRAINT "StockOperation_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_branchId_positionId_fkey" FOREIGN KEY ("companyId", "branchId", "positionId") REFERENCES "StockPosition"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_operationId_fkey" FOREIGN KEY ("companyId", "operationId") REFERENCES "StockOperation"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_transferItemId_fkey" FOREIGN KEY ("companyId", "transferItemId") REFERENCES "StockTransferItem"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_branchId_reversalOfId_fkey" FOREIGN KEY ("companyId", "branchId", "reversalOfId") REFERENCES "StockMovement"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockHold" ADD CONSTRAINT "StockHold_companyId_branchId_positionId_fkey" FOREIGN KEY ("companyId", "branchId", "positionId") REFERENCES "StockPosition"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_companyId_branchId_positionId_fkey" FOREIGN KEY ("companyId", "branchId", "positionId") REFERENCES "StockPosition"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_companyId_branchId_locationId_fkey" FOREIGN KEY ("companyId", "branchId", "locationId") REFERENCES "StockLocation"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "Category"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_companyId_productId_lotId_fkey" FOREIGN KEY ("companyId", "productId", "lotId") REFERENCES "StockLot"("companyId", "productId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_companyId_branchId_countId_fkey" FOREIGN KEY ("companyId", "branchId", "countId") REFERENCES "StockCount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_companyId_branchId_positionId_fkey" FOREIGN KEY ("companyId", "branchId", "positionId") REFERENCES "StockPosition"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_firstBy_fkey" FOREIGN KEY ("firstBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_secondBy_fkey" FOREIGN KEY ("secondBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_companyId_sourceBranchId_fkey" FOREIGN KEY ("companyId", "sourceBranchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_companyId_targetBranchId_fkey" FOREIGN KEY ("companyId", "targetBranchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_companyId_transferId_sourceBranchId_targ_fkey" FOREIGN KEY ("companyId", "transferId", "sourceBranchId", "targetBranchId") REFERENCES "StockTransfer"("companyId", "id", "sourceBranchId", "targetBranchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_companyId_sourceBranchId_sourceId_produc_fkey" FOREIGN KEY ("companyId", "sourceBranchId", "sourceId", "productId", "lotKey") REFERENCES "StockPosition"("companyId", "branchId", "id", "productId", "lotKey") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_companyId_targetBranchId_targetId_produc_fkey" FOREIGN KEY ("companyId", "targetBranchId", "targetId", "productId", "lotKey") REFERENCES "StockPosition"("companyId", "branchId", "id", "productId", "lotKey") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockPolicy" ADD CONSTRAINT "StockPolicy_valid"
    CHECK ("expiryWarningDays" BETWEEN 1 AND 365 AND "adjustmentAutoLimit" >= 0
        AND "adjustmentAutoLimit" <> 'NaN'::numeric
        AND "secondCountThreshold" >= 0 AND "secondCountThreshold" <> 'NaN'::numeric);
ALTER TABLE "StockLocation" ADD CONSTRAINT "StockLocation_default_active"
    CHECK (NOT "isDefault" OR ("disabledAt" IS NULL AND "code" = 'PADRAO'));
CREATE UNIQUE INDEX "StockLocation_one_default"
    ON "StockLocation" ("companyId", "branchId") WHERE "isDefault";

ALTER TABLE "StockLot" ADD CONSTRAINT "StockLot_dates"
    CHECK ("madeOn" IS NULL OR "expiresOn" IS NULL OR "madeOn" <= "expiresOn");
ALTER TABLE "StockPosition" ADD CONSTRAINT "StockPosition_lot_key"
    CHECK ("lotKey" = coalesce("lotId", '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE "StockPosition" ADD CONSTRAINT "StockPosition_buckets"
    CHECK ("reserved" >= 0 AND "blocked" >= 0 AND "checking" >= 0 AND "revision" >= 0
        AND "free" <> 'NaN'::numeric AND "reserved" <> 'NaN'::numeric
        AND "blocked" <> 'NaN'::numeric AND "checking" <> 'NaN'::numeric
        AND ("free" >= 0 OR ("lotId" IS NULL AND "reserved" = 0 AND "blocked" = 0 AND "checking" = 0)));
ALTER TABLE "StockValuation" ADD CONSTRAINT "StockValuation_cost_state"
    CHECK ("quantity" <> 'NaN'::numeric AND ("average" IS NULL OR ("average" >= 0 AND "average" <> 'NaN'::numeric))
        AND ("value" IS NULL OR ("value" >= 0 AND "value" <> 'NaN'::numeric))
        AND (("quantity" = 0 AND "average" IS NULL AND coalesce("value", -1) = 0)
          OR ("quantity" < 0 AND "average" IS NULL AND "value" IS NULL)
          OR ("quantity" > 0 AND (("average" IS NULL) = ("value" IS NULL)))));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_quantities"
    CHECK ("quantity" > 0 AND "factor" > 0 AND "baseQuantity" > 0
        AND "quantity" <> 'NaN'::numeric AND "factor" <> 'NaN'::numeric AND "baseQuantity" <> 'NaN'::numeric
        AND "quantity" * "factor" = "baseQuantity"
        AND ("unitCost" IS NULL OR ("unitCost" >= 0 AND "unitCost" <> 'NaN'::numeric))
        AND abs("deltaTransit") IN (0, "baseQuantity")
        AND "afterBalance" = "beforeBalance" + "deltaFree" + "deltaReserved" + "deltaBlocked" + "deltaChecking"
        AND abs("afterBalance" - "beforeBalance") IN (0, "baseQuantity") AND "revision" > 0);
CREATE UNIQUE INDEX "StockMovement_initial_once"
    ON "StockMovement" ("companyId", "branchId", "positionId") WHERE "type" = 'INITIAL_BALANCE';
ALTER TABLE "StockHold" ADD CONSTRAINT "StockHold_quantities"
    CHECK ("original" > 0 AND "original" <> 'NaN'::numeric AND "remaining" >= 0 AND "remaining" <= "original");
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_delta"
    CHECK ("delta" <> 0 AND "delta" <> 'NaN'::numeric);
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_scope"
    CHECK (("lotId" IS NULL OR "productId" IS NOT NULL) AND (NOT "lockLocation" OR "locationId" IS NOT NULL));
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_counts"
    CHECK (("first" >= 0 AND "first" <> 'NaN'::numeric) AND ("second" >= 0 AND "second" <> 'NaN'::numeric));
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_distinct_branches"
    CHECK ("sourceBranchId" <> "targetBranchId" AND "number" > 0);
ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_quantities"
    CHECK ("quantity" > 0 AND "quantity" <> 'NaN'::numeric
        AND "sent" IN (0, "quantity") AND "received" >= 0 AND "returned" >= 0 AND "lost" >= 0
        AND "confirmed" >= 0 AND "confirmed" <= "received" AND "received" + "returned" + "lost" <= "sent"
        AND "divergent" BETWEEN 0 AND "sent" - "received" - "returned" - "lost"
        AND ("cost" IS NULL OR ("cost" >= 0 AND "cost" <> 'NaN'::numeric)));
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_strict_collectors"
    CHECK (("strictBlind" AND "blind" AND cardinality("counterIds") BETWEEN 1 AND 40
        AND NOT "actorId" = ANY("counterIds")) OR (NOT "strictBlind" AND cardinality("counterIds") = 0));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_transfer_link"
    CHECK (("transferItemId" IS NOT NULL) = ("type" IN ('TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_RELEASE', 'TRANSFER_RETURN', 'TRANSFER_LOSS')));

CREATE FUNCTION "protect_stock_position"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' AND NEW."free" = 0 AND NEW."reserved" = 0
        AND NEW."blocked" = 0 AND NEW."checking" = 0 AND NEW."revision" = 0 THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'stock positions require a movement' USING ERRCODE = '42501';
END
$$;
CREATE TRIGGER "StockPosition_ledger_only"
    BEFORE INSERT OR UPDATE OR DELETE ON "StockPosition"
    FOR EACH ROW EXECUTE FUNCTION "protect_stock_position"();
CREATE TRIGGER "StockPosition_no_truncate"
    BEFORE TRUNCATE ON "StockPosition" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

CREATE FUNCTION "post_stock_movement"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."transferItemId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "StockTransferItem" item
        WHERE (item."companyId", item.id) = (NEW."companyId", NEW."transferItemId")
          AND CASE WHEN NEW."type" IN ('TRANSFER_IN', 'TRANSFER_RELEASE')
            THEN (NEW."branchId", NEW."positionId") = (item."targetBranchId", item."targetId")
            ELSE (NEW."branchId", NEW."positionId") = (item."sourceBranchId", item."sourceId")
          END
    ) THEN
        RAISE EXCEPTION 'stock movement does not match transfer item position' USING ERRCODE = '23514';
    END IF;
    UPDATE "StockPosition"
    SET "free" = "free" + NEW."deltaFree", "reserved" = "reserved" + NEW."deltaReserved",
        "blocked" = "blocked" + NEW."deltaBlocked", "checking" = "checking" + NEW."deltaChecking",
        "revision" = NEW."revision"
    WHERE "companyId" = NEW."companyId" AND "branchId" = NEW."branchId" AND "id" = NEW."positionId"
        AND "revision" = NEW."revision" - 1 AND "free" + "reserved" + "blocked" + "checking" = NEW."beforeBalance";
    IF NOT FOUND THEN
        RAISE EXCEPTION 'stock position changed' USING ERRCODE = '40001';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER "StockMovement_post"
    AFTER INSERT ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION "post_stock_movement"();
CREATE TRIGGER "StockMovement_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "StockMovement"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

CREATE FUNCTION "protect_stock_operation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."result" IS NOT NULL THEN
        RAISE EXCEPTION 'completed stock operations are immutable' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER "StockOperation_finalized"
    BEFORE UPDATE ON "StockOperation" FOR EACH ROW EXECUTE FUNCTION "protect_stock_operation"();
CREATE TRIGGER "StockOperation_no_removal"
    BEFORE DELETE OR TRUNCATE ON "StockOperation"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

INSERT INTO "Permission" ("key") VALUES
    ('inventory.availability.read'),
    ('inventory.cost.read'),
    ('inventory.valuation.read'),
    ('inventory.initial_balance.create'),
    ('inventory.entries.create'),
    ('inventory.exits.create'),
    ('inventory.losses.create'),
    ('inventory.movements.read'),
    ('inventory.movements.reverse'),
    ('inventory.locations.read'),
    ('inventory.locations.manage'),
    ('inventory.locations.transfer'),
    ('inventory.lots.read'),
    ('inventory.lots.manage'),
    ('inventory.blocks.manage'),
    ('inventory.counts.create'),
    ('inventory.counts.record'),
    ('inventory.counts.review'),
    ('inventory.counts.approve'),
    ('inventory.adjustments.request'),
    ('inventory.adjustments.approve'),
    ('inventory.transfers.create'),
    ('inventory.transfers.approve'),
    ('inventory.transfers.dispatch'),
    ('inventory.transfers.receive'),
    ('inventory.transfers.resolve'),
    ('inventory.negative.authorize'),
    ('inventory.settings.manage'),
    ('inventory.reports.read'),
    ('inventory.reports.export');

-- Localização de referência sem valores ou saldos para filiais existentes.
INSERT INTO "StockLocation" ("companyId", "branchId", "id", "code", "name", "isDefault", "updatedAt")
SELECT "companyId", "id", gen_random_uuid(), 'PADRAO', 'Localização padrão', true, CURRENT_TIMESTAMP FROM "Branch";

COMMIT;
