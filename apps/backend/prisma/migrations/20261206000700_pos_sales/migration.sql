BEGIN;

-- CreateEnum
CREATE TYPE "PosTerminalState" AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "PosSessionState" AS ENUM ('OPEN', 'CLOSING', 'CLOSED');

-- CreateEnum
CREATE TYPE "PosSaleState" AS ENUM ('DRAFT', 'SUSPENDED', 'PAYMENT_PENDING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PosPaymentKind" AS ENUM ('CASH', 'PIX', 'DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT', 'FOOD_VOUCHER', 'MEAL_VOUCHER', 'STORE_CREDIT', 'OTHER');

-- CreateEnum
CREATE TYPE "PosPaymentState" AS ENUM ('PENDING', 'INTERNAL', 'MANUAL_CONFIRMED', 'REJECTED', 'DIVERGENT', 'REFUND_PENDING', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PosCashKind" AS ENUM ('OPENING', 'SUPPLY', 'WITHDRAWAL', 'SALE', 'REFUND', 'CORRECTION_IN', 'CORRECTION_OUT');

-- CreateEnum
CREATE TYPE "PosRequestState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PosCondition" AS ENUM ('SELLABLE', 'CHECKING', 'DAMAGED', 'LOSS');

-- CreateEnum
CREATE TYPE "PosRefundState" AS ENUM ('PENDING', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "PosReviewState" AS ENUM ('REVIEWED', 'DISCREPANCY', 'RECONCILED');

-- CreateTable
CREATE TABLE "PosTerminal" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(240),
    "location" VARCHAR(100),
    "equipmentRef" VARCHAR(80),
    "state" "PosTerminalState" NOT NULL DEFAULT 'ACTIVE',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosTerminal_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosSession" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "terminalId" UUID NOT NULL,
    "operatorId" UUID NOT NULL,
    "openedById" UUID NOT NULL,
    "nextOperatorId" UUID,
    "handoffUntil" TIMESTAMPTZ(3),
    "state" "PosSessionState" NOT NULL DEFAULT 'OPEN',
    "opening" DECIMAL(16,2) NOT NULL,
    "notes" VARCHAR(240),
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosSession_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosCommand" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "actorId" UUID NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCommand_pkey" PRIMARY KEY ("companyId","key")
);

-- CreateTable
CREATE TABLE "PosSale" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "operatorId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" UUID,
    "buyerId" UUID,
    "state" "PosSaleState" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "surcharge" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "cart" JSONB NOT NULL,
    "reason" VARCHAR(240),
    "approvedRevision" INTEGER,
    "approvedById" UUID,
    "approvalUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "preparedUntil" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosSale_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosSaleItem" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "locationId" UUID,
    "line" INTEGER NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "factor" DECIMAL(20,6) NOT NULL,
    "baseQuantity" DECIMAL(20,6) NOT NULL,
    "unitPrice" DECIMAL(18,4) NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "sourceId" UUID,
    "gross" DECIMAL(16,2) NOT NULL,
    "discount" DECIMAL(16,2) NOT NULL,
    "surcharge" DECIMAL(16,2) NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "tracked" BOOLEAN NOT NULL,

    CONSTRAINT "PosSaleItem_pkey" PRIMARY KEY ("companyId","branchId","saleId","id")
);

-- CreateTable
CREATE TABLE "PosPriceTier" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "minimum" DECIMAL(20,6) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PosPriceTier_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosAuthority" (
    "companyId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "discountPercent" DECIMAL(5,2) NOT NULL,
    "creditException" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "withdrawalApproval" DECIMAL(16,2) NOT NULL DEFAULT 0,

    CONSTRAINT "PosAuthority_pkey" PRIMARY KEY ("companyId","roleId")
);

-- CreateTable
CREATE TABLE "PosPaymentPolicy" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "enabled" "PosPaymentKind"[] DEFAULT ARRAY['CASH']::"PosPaymentKind"[],
    "maxInstallments" INTEGER NOT NULL DEFAULT 1,
    "minimumInstallment" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "vouchers" UUID[] DEFAULT ARRAY[]::UUID[],
    "blindClosing" BOOLEAN NOT NULL DEFAULT true,
    "closingTolerance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "allowOverdueException" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PosPaymentPolicy_pkey" PRIMARY KEY ("companyId","branchId")
);

-- CreateTable
CREATE TABLE "PosPaymentProvider" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "merchantRef" VARCHAR(64) NOT NULL,
    "terminalRef" VARCHAR(64) NOT NULL,
    "terminalId" UUID,
    "methods" "PosPaymentKind"[],
    "brands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PosPaymentProvider_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosPaymentFee" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "PosPaymentKind" NOT NULL,
    "brand" VARCHAR(32) NOT NULL,
    "installments" INTEGER NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "settlementDays" INTEGER NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PosPaymentFee_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosPayment" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "providerId" UUID,
    "kind" "PosPaymentKind" NOT NULL,
    "state" "PosPaymentState" NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "tendered" DECIMAL(16,2),
    "change" DECIMAL(16,2),
    "brand" VARCHAR(32),
    "installments" INTEGER NOT NULL DEFAULT 1,
    "schedule" JSONB,
    "feeRate" DECIMAL(5,2),
    "estimatedFee" DECIMAL(16,2),
    "estimatedNet" DECIMAL(16,2),
    "providerSnapshot" JSONB,
    "externalKey" CHAR(64),
    "externalReference" VARCHAR(64),
    "nsu" VARCHAR(12),
    "authorizationRef" VARCHAR(12),
    "endToEndId" VARCHAR(32),
    "recordedById" UUID NOT NULL,
    "confirmedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosPayment_pkey" PRIMARY KEY ("companyId","branchId","saleId","id")
);

-- CreateTable
CREATE TABLE "PosAllocation" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "positionId" UUID NOT NULL,
    "holdId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "releasedAt" TIMESTAMPTZ(3),
    "issuedId" UUID,

    CONSTRAINT "PosAllocation_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosCreditReservation" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "buyerId" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revision" INTEGER NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "customerRevision" INTEGER NOT NULL,
    "credentialDigest" CHAR(64) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "releasedAt" TIMESTAMPTZ(3),
    "exceptionAmount" DECIMAL(16,2),
    "exceptionOverdue" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PosCreditReservation_pkey" PRIMARY KEY ("companyId","branchId","saleId")
);

-- CreateTable
CREATE TABLE "PosCreditObligation" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "buyerId" UUID,
    "original" DECIMAL(16,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCreditObligation_pkey" PRIMARY KEY ("companyId","branchId","saleId")
);

-- CreateTable
CREATE TABLE "PosCreditException" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "authorizedAmount" DECIMAL(16,2) NOT NULL,
    "maxExcess" DECIMAL(16,2) NOT NULL,
    "allowOverdue" BOOLEAN NOT NULL,
    "approvedById" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosCreditException_pkey" PRIMARY KEY ("companyId","branchId","saleId")
);

-- CreateTable
CREATE TABLE "PosCashMovement" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "kind" "PosCashKind" NOT NULL,
    "originId" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "actorId" UUID NOT NULL,
    "approvedById" UUID,
    "reference" VARCHAR(100),
    "reason" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashMovement_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosWithdrawal" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "deciderId" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "reason" VARCHAR(240) NOT NULL,
    "destination" VARCHAR(100) NOT NULL,
    "state" "PosRequestState" NOT NULL DEFAULT 'PENDING',
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosWithdrawal_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosClosing" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "operatorId" UUID NOT NULL,
    "expected" DECIMAL(18,2) NOT NULL,
    "tolerance" DECIMAL(16,2) NOT NULL,
    "totals" JSONB NOT NULL,
    "blind" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosClosing_pkey" PRIMARY KEY ("companyId","branchId","sessionId")
);

-- CreateTable
CREATE TABLE "PosCashCount" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "actorId" UUID NOT NULL,
    "counted" DECIMAL(16,2) NOT NULL,
    "difference" DECIMAL(18,2) NOT NULL,
    "reason" VARCHAR(240),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashCount_pkey" PRIMARY KEY ("companyId","branchId","sessionId","number")
);

-- CreateTable
CREATE TABLE "PosCashReview" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "countNumber" INTEGER NOT NULL,
    "state" "PosReviewState" NOT NULL,
    "note" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashReview_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosReturn" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "approverId" UUID,
    "state" "PosRequestState" NOT NULL DEFAULT 'PENDING',
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reason" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosReturn_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PosReturnItem" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "condition" "PosCondition" NOT NULL,

    CONSTRAINT "PosReturnItem_pkey" PRIMARY KEY ("companyId","branchId","saleId","returnId","itemId")
);

-- CreateTable
CREATE TABLE "PosReturnStock" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "allocationId" UUID NOT NULL,
    "movementId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,

    CONSTRAINT "PosReturnStock_pkey" PRIMARY KEY ("companyId","branchId","saleId","returnId","itemId","allocationId")
);

-- CreateTable
CREATE TABLE "PosRefund" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "kind" "PosPaymentKind" NOT NULL,
    "returnId" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "state" "PosRefundState" NOT NULL,
    "reason" VARCHAR(240) NOT NULL,
    "settlementRef" VARCHAR(64),
    "externalKey" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedById" UUID,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PosRefund_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosTerminal_companyId_branchId_number_key" ON "PosTerminal"("companyId", "branchId", "number");

-- CreateIndex
CREATE INDEX "PosSession_companyId_branchId_operatorId_openedAt_idx" ON "PosSession"("companyId", "branchId", "operatorId", "openedAt");

-- CreateIndex
CREATE INDEX "PosSession_companyId_branchId_terminalId_openedAt_idx" ON "PosSession"("companyId", "branchId", "terminalId", "openedAt");

-- CreateIndex
CREATE INDEX "PosSale_companyId_branchId_sessionId_state_idx" ON "PosSale"("companyId", "branchId", "sessionId", "state");

-- CreateIndex
CREATE INDEX "PosSale_companyId_branchId_createdAt_id_idx" ON "PosSale"("companyId", "branchId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PosSale_companyId_branchId_number_key" ON "PosSale"("companyId", "branchId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PosSaleItem_companyId_branchId_saleId_line_key" ON "PosSaleItem"("companyId", "branchId", "saleId", "line");

-- CreateIndex
CREATE UNIQUE INDEX "PosPriceTier_companyId_branchId_productId_minimum_key" ON "PosPriceTier"("companyId", "branchId", "productId", "minimum");

-- CreateIndex
CREATE UNIQUE INDEX "PosPaymentProvider_companyId_code_merchantRef_terminalRef_key" ON "PosPaymentProvider"("companyId", "code", "merchantRef", "terminalRef");

-- CreateIndex
CREATE INDEX "PosPayment_companyId_branchId_state_createdAt_idx" ON "PosPayment"("companyId", "branchId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PosPayment_companyId_externalKey_key" ON "PosPayment"("companyId", "externalKey");
CREATE UNIQUE INDEX "PosPayment_pix_identity_key" ON "PosPayment"("companyId", "endToEndId")
  WHERE "endToEndId" IS NOT NULL;
CREATE UNIQUE INDEX "PosPayment_provider_nsu_key" ON "PosPayment"("companyId",
  upper("providerSnapshot"->>'code'), upper("providerSnapshot"->>'merchantRef'), upper("providerSnapshot"->>'terminalRef'), "nsu")
  WHERE "nsu" IS NOT NULL;
CREATE UNIQUE INDEX "PosPayment_provider_reference_key" ON "PosPayment"("companyId",
  upper("providerSnapshot"->>'code'), upper("providerSnapshot"->>'merchantRef'), upper("providerSnapshot"->>'terminalRef'), upper("externalReference"))
  WHERE "externalReference" IS NOT NULL;

-- CreateIndex
CREATE INDEX "PosAllocation_companyId_branchId_saleId_idx" ON "PosAllocation"("companyId", "branchId", "saleId");

-- CreateIndex
CREATE UNIQUE INDEX "PosAllocation_companyId_branchId_saleId_itemId_id_key" ON "PosAllocation"("companyId", "branchId", "saleId", "itemId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PosAllocation_companyId_branchId_holdId_key" ON "PosAllocation"("companyId", "branchId", "holdId");

-- CreateIndex
CREATE INDEX "PosCreditReservation_companyId_customerId_expiresAt_idx" ON "PosCreditReservation"("companyId", "customerId", "expiresAt");

-- CreateIndex
CREATE INDEX "PosCreditObligation_companyId_customerId_dueDate_idx" ON "PosCreditObligation"("companyId", "customerId", "dueDate");

-- CreateIndex
CREATE INDEX "PosCashMovement_companyId_branchId_sessionId_createdAt_idx" ON "PosCashMovement"("companyId", "branchId", "sessionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PosCashMovement_companyId_branchId_sessionId_kind_originId_key" ON "PosCashMovement"("companyId", "branchId", "sessionId", "kind", "originId");

-- CreateIndex
CREATE INDEX "PosWithdrawal_companyId_branchId_sessionId_state_idx" ON "PosWithdrawal"("companyId", "branchId", "sessionId", "state");

-- CreateIndex
CREATE INDEX "PosCashReview_companyId_branchId_sessionId_createdAt_idx" ON "PosCashReview"("companyId", "branchId", "sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "PosReturn_companyId_branchId_saleId_state_idx" ON "PosReturn"("companyId", "branchId", "saleId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "PosReturn_companyId_branchId_saleId_id_key" ON "PosReturn"("companyId", "branchId", "saleId", "id");

-- CreateIndex
CREATE INDEX "PosReturnItem_companyId_branchId_saleId_itemId_idx" ON "PosReturnItem"("companyId", "branchId", "saleId", "itemId");

-- CreateIndex
CREATE INDEX "PosReturnStock_companyId_branchId_allocationId_idx" ON "PosReturnStock"("companyId", "branchId", "allocationId");

-- CreateIndex
CREATE INDEX "PosRefund_companyId_branchId_saleId_paymentId_idx" ON "PosRefund"("companyId", "branchId", "saleId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PosRefund_companyId_externalKey_key" ON "PosRefund"("companyId", "externalKey");

-- AddForeignKey
ALTER TABLE "PosTerminal" ADD CONSTRAINT "PosTerminal_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosTerminal" ADD CONSTRAINT "PosTerminal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSession" ADD CONSTRAINT "PosSession_companyId_branchId_terminalId_fkey" FOREIGN KEY ("companyId", "branchId", "terminalId") REFERENCES "PosTerminal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSession" ADD CONSTRAINT "PosSession_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSession" ADD CONSTRAINT "PosSession_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSession" ADD CONSTRAINT "PosSession_nextOperatorId_fkey" FOREIGN KEY ("nextOperatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCommand" ADD CONSTRAINT "PosCommand_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCommand" ADD CONSTRAINT "PosCommand_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosSession"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_companyId_customerId_buyerId_fkey" FOREIGN KEY ("companyId", "customerId", "buyerId") REFERENCES "CustomerAuthorizedBuyer"("companyId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_companyId_branchId_locationId_fkey" FOREIGN KEY ("companyId", "branchId", "locationId") REFERENCES "StockLocation"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPriceTier" ADD CONSTRAINT "PosPriceTier_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPriceTier" ADD CONSTRAINT "PosPriceTier_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosAuthority" ADD CONSTRAINT "PosAuthority_companyId_roleId_fkey" FOREIGN KEY ("companyId", "roleId") REFERENCES "Role"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPaymentPolicy" ADD CONSTRAINT "PosPaymentPolicy_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPaymentProvider" ADD CONSTRAINT "PosPaymentProvider_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPaymentProvider" ADD CONSTRAINT "PosPaymentProvider_companyId_branchId_terminalId_fkey" FOREIGN KEY ("companyId", "branchId", "terminalId") REFERENCES "PosTerminal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPaymentFee" ADD CONSTRAINT "PosPaymentFee_companyId_branchId_providerId_fkey" FOREIGN KEY ("companyId", "branchId", "providerId") REFERENCES "PosPaymentProvider"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_companyId_branchId_providerId_fkey" FOREIGN KEY ("companyId", "branchId", "providerId") REFERENCES "PosPaymentProvider"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosAllocation" ADD CONSTRAINT "PosAllocation_companyId_branchId_saleId_itemId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "itemId") REFERENCES "PosSaleItem"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosAllocation" ADD CONSTRAINT "PosAllocation_companyId_branchId_positionId_fkey" FOREIGN KEY ("companyId", "branchId", "positionId") REFERENCES "StockPosition"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosAllocation" ADD CONSTRAINT "PosAllocation_companyId_branchId_holdId_fkey" FOREIGN KEY ("companyId", "branchId", "holdId") REFERENCES "StockHold"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosAllocation" ADD CONSTRAINT "PosAllocation_companyId_branchId_issuedId_fkey" FOREIGN KEY ("companyId", "branchId", "issuedId") REFERENCES "StockMovement"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditReservation" ADD CONSTRAINT "PosCreditReservation_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditReservation" ADD CONSTRAINT "PosCreditReservation_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditReservation" ADD CONSTRAINT "PosCreditReservation_companyId_customerId_buyerId_fkey" FOREIGN KEY ("companyId", "customerId", "buyerId") REFERENCES "CustomerAuthorizedBuyer"("companyId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditObligation" ADD CONSTRAINT "PosCreditObligation_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditObligation" ADD CONSTRAINT "PosCreditObligation_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditObligation" ADD CONSTRAINT "PosCreditObligation_companyId_customerId_buyerId_fkey" FOREIGN KEY ("companyId", "customerId", "buyerId") REFERENCES "CustomerAuthorizedBuyer"("companyId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditException" ADD CONSTRAINT "PosCreditException_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCreditException" ADD CONSTRAINT "PosCreditException_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosSession"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosWithdrawal" ADD CONSTRAINT "PosWithdrawal_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosSession"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosWithdrawal" ADD CONSTRAINT "PosWithdrawal_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosWithdrawal" ADD CONSTRAINT "PosWithdrawal_deciderId_fkey" FOREIGN KEY ("deciderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosClosing" ADD CONSTRAINT "PosClosing_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosSession"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosClosing" ADD CONSTRAINT "PosClosing_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashCount" ADD CONSTRAINT "PosCashCount_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosClosing"("companyId", "branchId", "sessionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashCount" ADD CONSTRAINT "PosCashCount_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashReview" ADD CONSTRAINT "PosCashReview_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosClosing"("companyId", "branchId", "sessionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashReview" ADD CONSTRAINT "PosCashReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_companyId_branchId_sessionId_fkey" FOREIGN KEY ("companyId", "branchId", "sessionId") REFERENCES "PosSession"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_companyId_branchId_saleId_returnId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "returnId") REFERENCES "PosReturn"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_companyId_branchId_saleId_itemId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "itemId") REFERENCES "PosSaleItem"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnStock" ADD CONSTRAINT "PosReturnStock_companyId_branchId_saleId_returnId_itemId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "returnId", "itemId") REFERENCES "PosReturnItem"("companyId", "branchId", "saleId", "returnId", "itemId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnStock" ADD CONSTRAINT "PosReturnStock_companyId_branchId_saleId_itemId_allocation_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "itemId", "allocationId") REFERENCES "PosAllocation"("companyId", "branchId", "saleId", "itemId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnStock" ADD CONSTRAINT "PosReturnStock_companyId_branchId_movementId_fkey" FOREIGN KEY ("companyId", "branchId", "movementId") REFERENCES "StockMovement"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_companyId_branchId_saleId_paymentId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "paymentId") REFERENCES "PosPayment"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_companyId_branchId_saleId_returnId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "returnId") REFERENCES "PosReturn"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PosTerminal" ADD CONSTRAINT "PosTerminal_number_positive" CHECK ("number" > 0);
ALTER TABLE "PosSession" ADD CONSTRAINT "PosSession_consistent" CHECK (
  "opening" >= 0 AND "opening" <> 'NaN'::numeric AND ("state" = 'CLOSED') = ("closedAt" IS NOT NULL)
  AND ("nextOperatorId" IS NULL) = ("handoffUntil" IS NULL));
CREATE UNIQUE INDEX "PosSession_live_terminal" ON "PosSession" ("companyId","branchId","terminalId") WHERE "state" <> 'CLOSED';
CREATE UNIQUE INDEX "PosSession_live_operator" ON "PosSession" ("companyId","operatorId") WHERE "state" <> 'CLOSED';
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_totals" CHECK (
  "number" > 0 AND "revision" > 0 AND "subtotal" >= 0 AND "discounts" >= 0 AND "surcharge" >= 0 AND "total" >= 0
  AND "subtotal" + "surcharge" - "discounts" = "total" AND "total" <> 'NaN'::numeric
  AND ("buyerId" IS NULL OR "customerId" IS NOT NULL)
  AND ("state" = 'COMPLETED') = ("completedAt" IS NOT NULL)
  AND ("approvedRevision" IS NULL) = ("approvalUntil" IS NULL)
  AND ("approvedRevision" IS NULL) = ("approvedById" IS NULL));
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_totals" CHECK (
  "line" > 0 AND "quantity" > 0 AND "factor" > 0 AND "quantity" * "factor" = "baseQuantity"
  AND "unitPrice" >= 0 AND "gross" >= 0 AND "discount" BETWEEN 0 AND "gross" AND "surcharge" >= 0
  AND "gross" + "surcharge" - "discount" = "total" AND "total" <> 'NaN'::numeric);
ALTER TABLE "PosPriceTier" ADD CONSTRAINT "PosPriceTier_values" CHECK ("minimum" > 0 AND "minimum" <> 'NaN'::numeric AND "price" >= 0 AND "price" <> 'NaN'::numeric);
ALTER TABLE "PosAuthority" ADD CONSTRAINT "PosAuthority_values" CHECK ("discountPercent" BETWEEN 0 AND 100 AND "creditException" >= 0 AND "creditException" <> 'NaN'::numeric
  AND "withdrawalApproval" >= 0 AND "withdrawalApproval" <> 'NaN'::numeric);
ALTER TABLE "PosPaymentPolicy" ADD CONSTRAINT "PosPaymentPolicy_limits" CHECK (
  "maxInstallments" BETWEEN 1 AND 24 AND "minimumInstallment" >= 0 AND "minimumInstallment" <> 'NaN'::numeric
  AND "closingTolerance" >= 0 AND "closingTolerance" <> 'NaN'::numeric);
ALTER TABLE "PosPaymentFee" ADD CONSTRAINT "PosPaymentFee_values" CHECK (
  "endsAt" > "startsAt" AND "rate" BETWEEN 0 AND 100 AND "installments" BETWEEN 1 AND 24 AND "settlementDays" BETWEEN 0 AND 365);
ALTER TABLE "PosPaymentFee" ADD CONSTRAINT "PosPaymentFee_no_overlap" EXCLUDE USING gist (
  "companyId" WITH =, "branchId" WITH =, "providerId" WITH =, "kind" WITH =, "brand" WITH =,
  "installments" WITH =, tstzrange("startsAt","endsAt",'[)') WITH &&);
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_terms" CHECK (
  "amount" > 0 AND "amount" <> 'NaN'::numeric AND "installments" BETWEEN 1 AND 24
  AND (("kind" IN ('CASH','STORE_CREDIT')) = ("providerId" IS NULL))
  AND (("kind" = 'CASH' AND "tendered" >= "amount" AND "change" = "tendered" - "amount" AND "tendered" IS NOT NULL AND "change" IS NOT NULL)
    OR ("kind" <> 'CASH' AND "tendered" IS NULL AND "change" IS NULL))
  AND (("confirmedById" IS NULL) = ("confirmedAt" IS NULL))
  AND (("externalKey" IS NULL) = ("confirmedAt" IS NULL)));
ALTER TABLE "PosAllocation" ADD CONSTRAINT "PosAllocation_values" CHECK (
  "quantity" > 0 AND "quantity" <> 'NaN'::numeric AND ("releasedAt" IS NULL OR "issuedId" IS NULL));
ALTER TABLE "PosCreditReservation" ADD CONSTRAINT "PosCreditReservation_values" CHECK (
  "amount" > 0 AND "amount" <> 'NaN'::numeric AND ("consumedAt" IS NULL OR "releasedAt" IS NULL));
ALTER TABLE "PosCreditObligation" ADD CONSTRAINT "PosCreditObligation_values" CHECK ("original" > 0 AND "original" <> 'NaN'::numeric);
ALTER TABLE "PosCreditException" ADD CONSTRAINT "PosCreditException_values" CHECK (
  "authorizedAmount" > 0 AND "authorizedAmount" <> 'NaN'::numeric AND "maxExcess" BETWEEN 0 AND "authorizedAmount");
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_amount" CHECK (
  "amount" <> 'NaN'::numeric AND (("kind" = 'OPENING' AND "amount" >= 0) OR ("kind" <> 'OPENING' AND "amount" > 0)));
ALTER TABLE "PosWithdrawal" ADD CONSTRAINT "PosWithdrawal_state" CHECK (
  "amount" > 0 AND "amount" <> 'NaN'::numeric AND ("state" <> 'PENDING') = ("decidedAt" IS NOT NULL)
  AND ("decidedAt" IS NULL) = ("deciderId" IS NULL) AND "requesterId" IS DISTINCT FROM "deciderId");
ALTER TABLE "PosCashCount" ADD CONSTRAINT "PosCashCount_values" CHECK (
  "number" > 0 AND "counted" >= 0 AND "counted" <> 'NaN'::numeric AND "difference" <> 'NaN'::numeric AND ("number" = 1 OR "reason" IS NOT NULL));
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_state" CHECK (
  "total" >= 0 AND "total" <> 'NaN'::numeric AND ("state" <> 'PENDING') = ("decidedAt" IS NOT NULL)
  AND ("decidedAt" IS NULL) = ("approverId" IS NULL) AND "requesterId" IS DISTINCT FROM "approverId");
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_values" CHECK (
  "quantity" > 0 AND "quantity" <> 'NaN'::numeric AND "value" >= 0 AND "value" <> 'NaN'::numeric);
ALTER TABLE "PosReturnStock" ADD CONSTRAINT "PosReturnStock_values" CHECK ("quantity" > 0 AND "quantity" <> 'NaN'::numeric);
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_values" CHECK (
  "amount" > 0 AND "amount" <> 'NaN'::numeric AND ("state" = 'CONFIRMED') = ("confirmedAt" IS NOT NULL)
  AND ("confirmedAt" IS NULL) = ("confirmedById" IS NULL)
  AND ("externalKey" IS NULL) = ("settlementRef" IS NULL));
CREATE FUNCTION "pos_protect_finalized"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_TABLE_NAME = 'PosSession' AND (to_jsonb(OLD)->>'state') = 'CLOSED')
      OR (TG_TABLE_NAME = 'PosSale' AND (to_jsonb(OLD)->>'state') IN ('COMPLETED','CANCELLED'))
      OR (TG_TABLE_NAME = 'PosPayment' AND (to_jsonb(OLD)->>'state') IN ('MANUAL_CONFIRMED','INTERNAL','DIVERGENT')
        AND EXISTS (SELECT 1 FROM "PosSale" s WHERE (s."companyId",s."branchId",s.id) =
        ((to_jsonb(OLD)->>'companyId')::uuid,(to_jsonb(OLD)->>'branchId')::uuid,(to_jsonb(OLD)->>'saleId')::uuid) AND s.state = 'COMPLETED'))
      OR (TG_TABLE_NAME = 'PosRefund' AND (to_jsonb(OLD)->>'state') = 'CONFIRMED')
      OR (TG_TABLE_NAME = 'PosReturn' AND (to_jsonb(OLD)->>'state') <> 'PENDING') THEN
    RAISE EXCEPTION 'Registro concluído do PDV não pode ser alterado' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Registro do PDV não pode ser excluído' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PosSession_final" BEFORE UPDATE OR DELETE ON "PosSession" FOR EACH ROW EXECUTE FUNCTION "pos_protect_finalized"();
CREATE TRIGGER "PosSale_final" BEFORE UPDATE OR DELETE ON "PosSale" FOR EACH ROW EXECUTE FUNCTION "pos_protect_finalized"();
CREATE TRIGGER "PosPayment_final" BEFORE UPDATE OR DELETE ON "PosPayment" FOR EACH ROW EXECUTE FUNCTION "pos_protect_finalized"();
CREATE TRIGGER "PosRefund_final" BEFORE UPDATE OR DELETE ON "PosRefund" FOR EACH ROW EXECUTE FUNCTION "pos_protect_finalized"();
CREATE TRIGGER "PosReturn_final" BEFORE UPDATE OR DELETE ON "PosReturn" FOR EACH ROW EXECUTE FUNCTION "pos_protect_finalized"();
CREATE TRIGGER "PosCashMovement_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosCashMovement" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();
CREATE TRIGGER "PosCashCount_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosCashCount" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();
CREATE TRIGGER "PosClosing_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosClosing" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();
CREATE TRIGGER "PosCashReview_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosCashReview" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();
CREATE TRIGGER "PosCreditObligation_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosCreditObligation" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();
CREATE TRIGGER "PosCommand_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosCommand" FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

CREATE FUNCTION "pos_guard_sale_completion"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE paid numeric;
BEGIN
  IF OLD.state <> 'COMPLETED' AND NEW.state = 'COMPLETED' THEN
    SELECT COALESCE(sum(p.amount), 0) INTO paid FROM "PosPayment" p
      WHERE (p."companyId",p."branchId",p."saleId")=(NEW."companyId",NEW."branchId",NEW.id)
        AND p.state IN ('INTERNAL','MANUAL_CONFIRMED');
    IF paid IS DISTINCT FROM NEW.total OR EXISTS (
      SELECT 1 FROM "PosPayment" p WHERE (p."companyId",p."branchId",p."saleId")=(NEW."companyId",NEW."branchId",NEW.id)
        AND p.state IN ('PENDING','DIVERGENT','REFUND_PENDING')
    ) THEN RAISE EXCEPTION 'Pagamentos da venda inconsistentes' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM "PosSaleItem" l WHERE (l."companyId",l."branchId",l."saleId") =
        (NEW."companyId",NEW."branchId",NEW.id)) OR EXISTS (
      SELECT 1 FROM "PosSaleItem" l WHERE (l."companyId",l."branchId",l."saleId")=(NEW."companyId",NEW."branchId",NEW.id)
        AND l.tracked AND l."baseQuantity" <> (
          SELECT COALESCE(sum(a.quantity), 0) FROM "PosAllocation" a JOIN "StockMovement" m
            ON (m."companyId",m."branchId",m.id)=(a."companyId",a."branchId",a."issuedId")
          WHERE (a."companyId",a."branchId",a."saleId",a."itemId")=(l."companyId",l."branchId",l."saleId",l.id)
            AND m.type='SALE' AND m."positionId"=a."positionId" AND m."deltaReserved"=-a.quantity
        )
    ) THEN RAISE EXCEPTION 'Movimentos da venda inconsistentes' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PosSale_guard_completion" BEFORE UPDATE ON "PosSale" FOR EACH ROW EXECUTE FUNCTION "pos_guard_sale_completion"();
CREATE FUNCTION "pos_guard_line_history"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; state_value text;
BEGIN
  row_data := CASE WHEN TG_OP = 'INSERT' THEN to_jsonb(NEW) ELSE to_jsonb(OLD) END;
  IF TG_TABLE_NAME = 'PosSaleItem' THEN
    SELECT state::text INTO state_value FROM "PosSale" s WHERE (s."companyId",s."branchId",s.id) =
      ((row_data->>'companyId')::uuid,(row_data->>'branchId')::uuid,(row_data->>'saleId')::uuid);
    IF state_value IN ('PAYMENT_PENDING','COMPLETED','CANCELLED') THEN
      RAISE EXCEPTION 'Itens da venda estão congelados' USING ERRCODE='55000';
    END IF;
  ELSE
    SELECT state::text INTO state_value FROM "PosReturn" r WHERE (r."companyId",r."branchId",r.id) =
      ((row_data->>'companyId')::uuid,(row_data->>'branchId')::uuid,(row_data->>'returnId')::uuid);
    IF state_value <> 'PENDING' THEN RAISE EXCEPTION 'Itens da devolução estão congelados' USING ERRCODE='55000'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "PosSaleItem_guard_history" BEFORE INSERT OR UPDATE OR DELETE ON "PosSaleItem" FOR EACH ROW EXECUTE FUNCTION "pos_guard_line_history"();
CREATE TRIGGER "PosReturnItem_guard_history" BEFORE INSERT OR UPDATE OR DELETE ON "PosReturnItem" FOR EACH ROW EXECUTE FUNCTION "pos_guard_line_history"();


INSERT INTO "Permission" ("key") VALUES
    ('pos.terminals.manage'),
    ('pos.sessions.read'),
    ('pos.sessions.read_all'),
    ('pos.sessions.handoff'),
    ('pos.prices.manage'),
    ('pos.prices.override'),
    ('pos.discounts.apply'),
    ('pos.discounts.approve'),
    ('pos.surcharges.apply'),
    ('pos.sales.suspend'),
    ('pos.sales.resume'),
    ('pos.sales.cancel'),
    ('pos.sales.cost.read'),
    ('pos.sales.read_own'),
    ('pos.authorities.manage'),
    ('pos.payments.record'),
    ('pos.payments.confirm'),
    ('pos.payments.recover'),
    ('pos.payments.providers'),
    ('pos.payments.fees'),
    ('pos.payments.net.read'),
    ('pos.payments.policy'),
    ('pos.credit.confirm'),
    ('pos.credit.exception'),
    ('pos.sales.complete'),
    ('pos.withdrawals.approve'),
    ('pos.cash.close_other'),
    ('pos.cash.expected'),
    ('pos.cash.recount'),
    ('pos.cash.corrections'),
    ('pos.returns.request'),
    ('pos.returns.approve'),
    ('pos.refunds.confirm'),
    ('pos.payments.void'),
    ('pos.reports.read'),
    ('pos.reports.export'),
    ('pos.audit.read');

COMMIT;
