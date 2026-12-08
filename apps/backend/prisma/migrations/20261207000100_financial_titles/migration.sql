BEGIN;

-- CreateEnum
CREATE TYPE "FinancialTitleKind" AS ENUM ('PAYABLE', 'RECEIVABLE');

-- CreateEnum
CREATE TYPE "FinancialSettlementState" AS ENUM ('REQUESTED', 'APPROVED', 'POSTED', 'REVERSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "FinancialTitle" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "FinancialTitleKind" NOT NULL,
    "customerId" UUID,
    "supplierId" UUID,
    "reference" VARCHAR(80) NOT NULL,
    "description" VARCHAR(240) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "controlCategoryId" UUID NOT NULL,
    "journalId" UUID NOT NULL,
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "FinancialTitle_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialInstallment" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "principal" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "FinancialInstallment_pkey" PRIMARY KEY ("companyId","branchId","titleId","number")
);

-- CreateTable
CREATE TABLE "FinancialApprovalLimit" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "maximum" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "FinancialApprovalLimit_pkey" PRIMARY KEY ("companyId","branchId","membershipId")
);

-- CreateTable
CREATE TABLE "FinancialSettlement" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "installmentNumber" INTEGER NOT NULL,
    "accountId" UUID NOT NULL,
    "bankCategoryId" UUID NOT NULL,
    "surchargeCategoryId" UUID,
    "discountCategoryId" UUID,
    "reference" VARCHAR(80) NOT NULL,
    "principal" DECIMAL(18,2) NOT NULL,
    "interest" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "penalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cashDate" DATE NOT NULL,
    "state" "FinancialSettlementState" NOT NULL DEFAULT 'REQUESTED',
    "requestedById" UUID NOT NULL,
    "approvedById" UUID,
    "journalId" UUID,

    CONSTRAINT "FinancialSettlement_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE INDEX "FinancialTitle_companyId_customerId_idx" ON "FinancialTitle"("companyId", "customerId");

-- CreateIndex
CREATE INDEX "FinancialTitle_companyId_supplierId_idx" ON "FinancialTitle"("companyId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTitle_companyId_branchId_kind_reference_key" ON "FinancialTitle"("companyId", "branchId", "kind", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTitle_companyId_branchId_journalId_key" ON "FinancialTitle"("companyId", "branchId", "journalId");

-- CreateIndex
CREATE INDEX "FinancialInstallment_companyId_branchId_dueDate_idx" ON "FinancialInstallment"("companyId", "branchId", "dueDate");

-- CreateIndex
CREATE INDEX "FinancialSettlement_companyId_branchId_titleId_installmentN_idx" ON "FinancialSettlement"("companyId", "branchId", "titleId", "installmentNumber", "state");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialSettlement_companyId_branchId_accountId_reference_key" ON "FinancialSettlement"("companyId", "branchId", "accountId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialSettlement_companyId_branchId_journalId_key" ON "FinancialSettlement"("companyId", "branchId", "journalId");

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_controlCategoryId_fkey" FOREIGN KEY ("companyId", "controlCategoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialInstallment" ADD CONSTRAINT "FinancialInstallment_companyId_branchId_titleId_fkey" FOREIGN KEY ("companyId", "branchId", "titleId") REFERENCES "FinancialTitle"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialApprovalLimit" ADD CONSTRAINT "FinancialApprovalLimit_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialApprovalLimit" ADD CONSTRAINT "FinancialApprovalLimit_companyId_membershipId_fkey" FOREIGN KEY ("companyId", "membershipId") REFERENCES "Membership"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_branchId_titleId_installment_fkey" FOREIGN KEY ("companyId", "branchId", "titleId", "installmentNumber") REFERENCES "FinancialInstallment"("companyId", "branchId", "titleId", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_branchId_accountId_fkey" FOREIGN KEY ("companyId", "branchId", "accountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_bankCategoryId_fkey" FOREIGN KEY ("companyId", "bankCategoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_surchargeCategoryId_fkey" FOREIGN KEY ("companyId", "surchargeCategoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_discountCategoryId_fkey" FOREIGN KEY ("companyId", "discountCategoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSettlement" ADD CONSTRAINT "FinancialSettlement_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "FinancialTitle"
  ADD CONSTRAINT "FinancialTitle_party" CHECK (
    (kind = 'PAYABLE' AND "supplierId" IS NOT NULL AND "customerId" IS NULL)
    OR (kind = 'RECEIVABLE' AND "customerId" IS NOT NULL AND "supplierId" IS NULL)),
  ADD CONSTRAINT "FinancialTitle_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99);
ALTER TABLE "FinancialInstallment"
  ADD CONSTRAINT "FinancialInstallment_amount" CHECK (principal BETWEEN 0.01 AND 9999999999999999.99),
  ADD CONSTRAINT "FinancialInstallment_number" CHECK ("number" BETWEEN 1 AND 48);
ALTER TABLE "FinancialApprovalLimit"
  ADD CONSTRAINT "FinancialApprovalLimit_amount" CHECK (maximum BETWEEN 0 AND 9999999999999999.99);
ALTER TABLE "FinancialSettlement"
  ADD CONSTRAINT "FinancialSettlement_positive" CHECK (
    principal BETWEEN 0.01 AND 9999999999999999.99 AND interest BETWEEN 0 AND 9999999999999999.99
    AND penalty BETWEEN 0 AND 9999999999999999.99 AND discount BETWEEN 0 AND principal
    AND principal + interest + penalty - discount BETWEEN 0.01 AND 9999999999999999.99
    AND ("surchargeCategoryId" IS NOT NULL) = (interest + penalty > 0)
    AND ("discountCategoryId" IS NOT NULL) = (discount > 0)),
  ADD CONSTRAINT "FinancialSettlement_evidence" CHECK (
    ("approvedById" IS NULL OR "approvedById" <> "requestedById")
    AND (state NOT IN ('POSTED', 'REVERSED')) = ("journalId" IS NULL)
    AND (state <> 'APPROVED' OR "approvedById" IS NOT NULL));

CREATE FUNCTION financial_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  installment_amount numeric;
  principal_posted numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'REQUESTED' OR NEW."approvedById" IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid financial settlement creation' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state','approvedById','journalId']) <>
       (to_jsonb(OLD) - ARRAY['state','approvedById','journalId'])
    OR NOT (
      (OLD.state = 'REQUESTED' AND NEW.state IN ('APPROVED','POSTED','CANCELLED'))
      OR (OLD.state = 'APPROVED' AND NEW.state IN ('POSTED','CANCELLED'))
      OR (OLD.state = 'POSTED' AND NEW.state = 'REVERSED'))
    OR (NEW.state <> 'APPROVED' AND NEW."approvedById" IS DISTINCT FROM OLD."approvedById")
    OR (OLD."journalId" IS NOT NULL AND NEW."journalId" IS DISTINCT FROM OLD."journalId") THEN
    RAISE EXCEPTION 'Invalid change to financial settlement' USING ERRCODE = '23514';
  END IF;
  IF NEW.state = 'POSTED' THEN
    SELECT principal INTO STRICT installment_amount FROM "FinancialInstallment"
    WHERE ("companyId","branchId","titleId","number") = (NEW."companyId",NEW."branchId",NEW."titleId",NEW."installmentNumber")
    FOR UPDATE;
    SELECT coalesce(sum(principal), 0) INTO principal_posted FROM "FinancialSettlement"
    WHERE ("companyId","branchId","titleId","installmentNumber") =
          (NEW."companyId",NEW."branchId",NEW."titleId",NEW."installmentNumber") AND state = 'POSTED';
    IF principal_posted + NEW.principal > installment_amount THEN
      RAISE EXCEPTION 'Installment balance exceeded' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "FinancialTitle" t
      JOIN "FinancialJournal" j ON (j."companyId",j."branchId",j.id) = (NEW."companyId",NEW."branchId",NEW."journalId")
      WHERE (t."companyId",t."branchId",t.id) = (NEW."companyId",NEW."branchId",NEW."titleId")
      AND t."cancelledAt" IS NULL AND j.sealed AND j."cashDate" = NEW."cashDate"
      AND (t.kind <> 'PAYABLE' OR (OLD.state = 'APPROVED' AND NEW."approvedById" <> j."actorId"))
    ) THEN
      RAISE EXCEPTION 'Financial settlement missing valid posting or approval' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.state = 'REVERSED' AND NOT EXISTS (
    SELECT 1 FROM "FinancialJournal" j
    WHERE (j."companyId",j."branchId",j."reversalOfId") = (NEW."companyId",NEW."branchId",NEW."journalId") AND j.sealed
  ) THEN
    RAISE EXCEPTION 'Financial settlement requires compensating journal' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER financial_settlement_transition BEFORE INSERT OR UPDATE ON "FinancialSettlement"
  FOR EACH ROW EXECUTE FUNCTION financial_settlement_guard();
CREATE TRIGGER financial_settlement_no_delete BEFORE DELETE ON "FinancialSettlement"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_installment_immutable BEFORE UPDATE OR DELETE ON "FinancialInstallment"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();

INSERT INTO "Permission" ("key") VALUES
 ('finance.payables.read'), ('finance.payables.create'), ('finance.receivables.read'), ('finance.receivables.create'),
 ('finance.payments.request'), ('finance.receipts.request'), ('finance.approvals.manage'), ('finance.approvals.decide'),
 ('finance.settlements.post'), ('finance.settlements.cancel'), ('finance.settlements.reverse'), ('finance.titles.cancel'),
 ('finance.reports.read'), ('finance.reports.export');

COMMIT;

