BEGIN;

-- CreateEnum
CREATE TYPE "FinancialPosEventKind" AS ENUM ('SALE', 'SALE_COST', 'RETURN', 'RETURN_COST', 'CASH_MOVEMENT', 'EXTERNAL_REFUND');

-- AlterTable
ALTER TABLE "FinancialTitle" ADD COLUMN     "posCreditSaleId" UUID;

-- CreateTable
CREATE TABLE "FinancialPosConfiguration" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "openingJournalId" UUID NOT NULL,
    "configuredById" UUID NOT NULL,
    "activatedById" UUID,
    "activatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "FinancialPosConfiguration_pkey" PRIMARY KEY ("companyId","branchId")
);

-- CreateTable
CREATE TABLE "FinancialPosEvent" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" "FinancialPosEventKind" NOT NULL,
    "sourceId" UUID NOT NULL,
    "saleId" UUID,
    "creditReduction" DECIMAL(18,2),
    "rawCost" DECIMAL(26,8),
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "journalId" UUID,
    "incomplete" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "FinancialPosEvent_pkey" PRIMARY KEY ("companyId","branchId","kind","sourceId")
);

-- CreateTable
CREATE TABLE "FinancialExternalReceivable" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "expectedDate" DATE,
    "gross" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "FinancialExternalReceivable_pkey" PRIMARY KEY ("companyId","branchId","saleId","paymentId")
);

-- CreateTable
CREATE TABLE "FinancialExternalReceipt" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "gross" DECIMAL(18,2) NOT NULL,
    "fee" DECIMAL(18,2) NOT NULL,
    "journalId" UUID NOT NULL,
    "reversedAt" TIMESTAMPTZ(3),

    CONSTRAINT "FinancialExternalReceipt_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FinancialPosConfiguration_companyId_branchId_openingJournal_key" ON "FinancialPosConfiguration"("companyId", "branchId", "openingJournalId");

-- CreateIndex
CREATE INDEX "FinancialPosEvent_companyId_branchId_occurredAt_idx" ON "FinancialPosEvent"("companyId", "branchId", "occurredAt");

-- CreateIndex
CREATE INDEX "FinancialPosEvent_companyId_branchId_saleId_kind_idx" ON "FinancialPosEvent"("companyId", "branchId", "saleId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialPosEvent_companyId_branchId_journalId_key" ON "FinancialPosEvent"("companyId", "branchId", "journalId");

-- CreateIndex
CREATE INDEX "FinancialExternalReceivable_companyId_branchId_expectedDate_idx" ON "FinancialExternalReceivable"("companyId", "branchId", "expectedDate");

-- CreateIndex
CREATE INDEX "FinancialExternalReceipt_companyId_branchId_saleId_paymentI_idx" ON "FinancialExternalReceipt"("companyId", "branchId", "saleId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialExternalReceipt_companyId_branchId_reference_key" ON "FinancialExternalReceipt"("companyId", "branchId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialExternalReceipt_companyId_branchId_journalId_key" ON "FinancialExternalReceipt"("companyId", "branchId", "journalId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTitle_companyId_branchId_posCreditSaleId_key" ON "FinancialTitle"("companyId", "branchId", "posCreditSaleId");

-- AddForeignKey
ALTER TABLE "FinancialTitle" ADD CONSTRAINT "FinancialTitle_companyId_branchId_posCreditSaleId_fkey" FOREIGN KEY ("companyId", "branchId", "posCreditSaleId") REFERENCES "PosCreditObligation"("companyId", "branchId", "saleId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosConfiguration" ADD CONSTRAINT "FinancialPosConfiguration_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosConfiguration" ADD CONSTRAINT "FinancialPosConfiguration_companyId_branchId_openingJourna_fkey" FOREIGN KEY ("companyId", "branchId", "openingJournalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosConfiguration" ADD CONSTRAINT "FinancialPosConfiguration_configuredById_fkey" FOREIGN KEY ("configuredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosConfiguration" ADD CONSTRAINT "FinancialPosConfiguration_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosEvent" ADD CONSTRAINT "FinancialPosEvent_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosEvent" ADD CONSTRAINT "FinancialPosEvent_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialPosEvent" ADD CONSTRAINT "FinancialPosEvent_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalReceivable" ADD CONSTRAINT "FinancialExternalReceivable_companyId_branchId_saleId_paym_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "paymentId") REFERENCES "PosPayment"("companyId", "branchId", "saleId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalReceipt" ADD CONSTRAINT "FinancialExternalReceipt_companyId_branchId_saleId_payment_fkey" FOREIGN KEY ("companyId", "branchId", "saleId", "paymentId") REFERENCES "FinancialExternalReceivable"("companyId", "branchId", "saleId", "paymentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalReceipt" ADD CONSTRAINT "FinancialExternalReceipt_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "FinancialPosConfiguration"
  ADD CONSTRAINT "FinancialPosConfiguration_actor" CHECK (("activatedById" IS NULL) = ("activatedAt" IS NULL)
    AND ("activatedById" IS NULL OR "activatedById" <> "configuredById"));
ALTER TABLE "FinancialTitle"
  ADD CONSTRAINT "FinancialTitle_pos_credit" CHECK ("posCreditSaleId" IS NULL OR kind = 'RECEIVABLE');
ALTER TABLE "FinancialPosEvent"
  ADD CONSTRAINT "FinancialPosEvent_credit" CHECK ("creditReduction" IS NULL OR
    (kind = 'RETURN' AND "creditReduction" BETWEEN 0 AND 9999999999999999.99)),
  ADD CONSTRAINT "FinancialPosEvent_cost" CHECK ("rawCost" IS NULL OR
    (kind IN ('SALE_COST','RETURN_COST') AND "rawCost" BETWEEN 0 AND 999999999999999999.99999999));
ALTER TABLE "FinancialExternalReceivable"
  ADD CONSTRAINT "FinancialExternalReceivable_gross" CHECK (gross BETWEEN 0.01 AND 9999999999999999.99);
ALTER TABLE "FinancialExternalReceipt"
  ADD CONSTRAINT "FinancialExternalReceipt_values" CHECK (gross BETWEEN 0.01 AND 9999999999999999.99 AND fee >= 0 AND fee < gross);

CREATE TRIGGER financial_pos_event_immutable BEFORE UPDATE OR DELETE ON "FinancialPosEvent"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_external_receivable_immutable BEFORE UPDATE OR DELETE ON "FinancialExternalReceivable"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_external_receipt_no_delete BEFORE DELETE ON "FinancialExternalReceipt"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_pos_configuration_no_delete BEFORE DELETE ON "FinancialPosConfiguration"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();

CREATE FUNCTION financial_pos_configuration_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."activatedAt" IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD."activatedAt" IS NULL AND
    (NEW."activatedAt" IS NULL OR
      (to_jsonb(NEW)-ARRAY['activatedAt','activatedById']) = (to_jsonb(OLD)-ARRAY['activatedAt','activatedById'])) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Active financial POS configuration is immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER financial_pos_configuration_guard BEFORE INSERT OR UPDATE ON "FinancialPosConfiguration"
  FOR EACH ROW EXECUTE FUNCTION financial_pos_configuration_guard();

CREATE FUNCTION financial_external_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  receivable_gross numeric;
  received numeric;
  refunded numeric;
BEGIN
  IF TG_OP = 'INSERT' AND NEW."reversedAt" IS NULL THEN
    SELECT gross INTO STRICT receivable_gross FROM "FinancialExternalReceivable"
    WHERE ("companyId","branchId","saleId","paymentId")=(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId") FOR UPDATE;
    SELECT coalesce(sum(gross),0) INTO received FROM "FinancialExternalReceipt"
    WHERE ("companyId","branchId","saleId","paymentId")=(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId") AND "reversedAt" IS NULL;
    SELECT coalesce(sum(amount),0) INTO refunded FROM "PosRefund"
    WHERE ("companyId","branchId","saleId","paymentId")=(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId")
      AND state='CONFIRMED' AND "returnId" IS NOT NULL;
    IF received + refunded + NEW.gross <= receivable_gross THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD."reversedAt" IS NULL AND NEW."reversedAt" IS NOT NULL
    AND (to_jsonb(NEW)-'reversedAt')=(to_jsonb(OLD)-'reversedAt')
    AND EXISTS (SELECT 1 FROM "FinancialJournal" j
      WHERE (j."companyId",j."branchId",j."reversalOfId")=(NEW."companyId",NEW."branchId",NEW."journalId") AND j.sealed) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Financial external settlement exceeds open balance or lacks a reversal' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER financial_external_receipt_guard BEFORE INSERT OR UPDATE ON "FinancialExternalReceipt"
  FOR EACH ROW EXECUTE FUNCTION financial_external_receipt_guard();

INSERT INTO "Permission" ("key") VALUES
 ('finance.pos.read'), ('finance.pos.configure'), ('finance.pos.activate'), ('finance.pos.replay'),
 ('finance.external.read'), ('finance.external.settle'), ('finance.external.reverse');

COMMIT;

