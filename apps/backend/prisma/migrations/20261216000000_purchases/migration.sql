-- CreateEnum
CREATE TYPE "PurchaseRequestState" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "PurchaseOrderState" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PurchaseReceiptState" AS ENUM ('DRAFT', 'CHECKING', 'CONFIRMED', 'CANCELLED', 'REVERSED');

-- CreateEnum
CREATE TYPE "PurchaseApprovalDecision" AS ENUM ('APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "PurchaseRequest" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "state" "PurchaseRequestState" NOT NULL DEFAULT 'DRAFT',
    "requestedById" UUID NOT NULL,
    "justification" VARCHAR(1000),
    "requiredAt" TIMESTAMPTZ(3),
    "submittedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PurchaseRequest_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PurchaseRequestItem" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "estimatedCost" DECIMAL(18,4),
    "notes" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PurchaseRequestItem_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "supplierId" UUID NOT NULL,
    "requestId" UUID,
    "createdById" UUID NOT NULL,
    "state" "PurchaseOrderState" NOT NULL DEFAULT 'DRAFT',
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freight" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "expectedAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "notes" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderItem" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "quantity" DECIMAL(20,6) NOT NULL,
    "receivedQuantity" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(18,4) NOT NULL,
    "discount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL,
    "notes" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE INDEX "PurchaseRequest_companyId_branchId_state_idx" ON "PurchaseRequest"("companyId", "branchId", "state");

-- CreateIndex
CREATE INDEX "PurchaseRequest_requestedById_idx" ON "PurchaseRequest"("requestedById");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseRequest_companyId_branchId_number_key" ON "PurchaseRequest"("companyId", "branchId", "number");

-- CreateIndex
CREATE INDEX "PurchaseRequestItem_companyId_branchId_requestId_idx" ON "PurchaseRequestItem"("companyId", "branchId", "requestId");

-- CreateIndex
CREATE INDEX "PurchaseRequestItem_companyId_productId_idx" ON "PurchaseRequestItem"("companyId", "productId");

-- CreateIndex
CREATE INDEX "PurchaseRequestItem_companyId_unitId_idx" ON "PurchaseRequestItem"("companyId", "unitId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_companyId_branchId_state_idx" ON "PurchaseOrder"("companyId", "branchId", "state");

-- CreateIndex
CREATE INDEX "PurchaseOrder_companyId_supplierId_idx" ON "PurchaseOrder"("companyId", "supplierId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_companyId_branchId_requestId_idx" ON "PurchaseOrder"("companyId", "branchId", "requestId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_createdById_idx" ON "PurchaseOrder"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_companyId_branchId_number_key" ON "PurchaseOrder"("companyId", "branchId", "number");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_companyId_branchId_orderId_idx" ON "PurchaseOrderItem"("companyId", "branchId", "orderId");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_companyId_productId_idx" ON "PurchaseOrderItem"("companyId", "productId");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_companyId_unitId_idx" ON "PurchaseOrderItem"("companyId", "unitId");

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequestItem" ADD CONSTRAINT "PurchaseRequestItem_companyId_branchId_requestId_fkey" FOREIGN KEY ("companyId", "branchId", "requestId") REFERENCES "PurchaseRequest"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequestItem" ADD CONSTRAINT "PurchaseRequestItem_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequestItem" ADD CONSTRAINT "PurchaseRequestItem_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_companyId_branchId_requestId_fkey" FOREIGN KEY ("companyId", "branchId", "requestId") REFERENCES "PurchaseRequest"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_companyId_branchId_orderId_fkey" FOREIGN KEY ("companyId", "branchId", "orderId") REFERENCES "PurchaseOrder"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_companyId_unitId_fkey" FOREIGN KEY ("companyId", "unitId") REFERENCES "MeasureUnit"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
