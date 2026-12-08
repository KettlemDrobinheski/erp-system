BEGIN;

-- CreateEnum
CREATE TYPE "FinancialOpeningKind" AS ENUM ('CREDIT', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "FinancialCreditRefundActionKind" AS ENUM ('PAYOUT', 'REALLOCATION');

-- CreateTable
CREATE TABLE "FinancialPosBackfill" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "cursorAt" TIMESTAMPTZ(3),
    "cursorRank" INTEGER,
    "cursorId" UUID,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialPosBackfill_pkey" PRIMARY KEY ("companyId","branchId")
);

-- CreateTable
CREATE TABLE "FinancialOpeningItem" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "kind" "FinancialOpeningKind" NOT NULL,
    "sourceId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "evidence" VARCHAR(80) NOT NULL,
    "equityCategoryId" UUID NOT NULL,
    "journalId" UUID,

    CONSTRAINT "FinancialOpeningItem_pkey" PRIMARY KEY ("companyId","branchId","kind","sourceId")
);

-- CreateTable
CREATE TABLE "FinancialCreditRefund" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "FinancialCreditRefund_pkey" PRIMARY KEY ("companyId","branchId","returnId")
);

-- CreateTable
CREATE TABLE "FinancialCreditRefundAction" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "kind" "FinancialCreditRefundActionKind" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "journalId" UUID NOT NULL,

    CONSTRAINT "FinancialCreditRefundAction_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialExternalOffset" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sourceSaleId" UUID NOT NULL,
    "sourcePaymentId" UUID NOT NULL,
    "targetSaleId" UUID NOT NULL,
    "targetPaymentId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "reversalOfId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialExternalOffset_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FinancialOpeningItem_companyId_branchId_journalId_key" ON "FinancialOpeningItem"("companyId", "branchId", "journalId");

-- CreateIndex
CREATE INDEX "FinancialCreditRefund_companyId_branchId_saleId_idx" ON "FinancialCreditRefund"("companyId", "branchId", "saleId");

-- CreateIndex
CREATE INDEX "FinancialCreditRefundAction_companyId_branchId_returnId_idx" ON "FinancialCreditRefundAction"("companyId", "branchId", "returnId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialCreditRefundAction_companyId_branchId_journalId_key" ON "FinancialCreditRefundAction"("companyId", "branchId", "journalId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialCreditRefundAction_companyId_branchId_kind_referen_key" ON "FinancialCreditRefundAction"("companyId", "branchId", "kind", "reference");

-- CreateIndex
CREATE INDEX "FinancialExternalOffset_companyId_branchId_sourceSaleId_sou_idx" ON "FinancialExternalOffset"("companyId", "branchId", "sourceSaleId", "sourcePaymentId");

-- CreateIndex
CREATE INDEX "FinancialExternalOffset_companyId_branchId_targetSaleId_tar_idx" ON "FinancialExternalOffset"("companyId", "branchId", "targetSaleId", "targetPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialExternalOffset_companyId_branchId_reference_key" ON "FinancialExternalOffset"("companyId", "branchId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialExternalOffset_companyId_branchId_reversalOfId_key" ON "FinancialExternalOffset"("companyId", "branchId", "reversalOfId");

-- AddForeignKey
ALTER TABLE "FinancialPosBackfill" ADD CONSTRAINT "FinancialPosBackfill_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "FinancialPosConfiguration"("companyId", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialOpeningItem" ADD CONSTRAINT "FinancialOpeningItem_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "FinancialPosConfiguration"("companyId", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialOpeningItem" ADD CONSTRAINT "FinancialOpeningItem_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialOpeningItem" ADD CONSTRAINT "FinancialOpeningItem_companyId_equityCategoryId_fkey" FOREIGN KEY ("companyId", "equityCategoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialOpeningItem" ADD CONSTRAINT "FinancialOpeningItem_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCreditRefund" ADD CONSTRAINT "FinancialCreditRefund_companyId_branchId_returnId_fkey" FOREIGN KEY ("companyId", "branchId", "returnId") REFERENCES "PosReturn"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCreditRefund" ADD CONSTRAINT "FinancialCreditRefund_companyId_branchId_saleId_fkey" FOREIGN KEY ("companyId", "branchId", "saleId") REFERENCES "PosSale"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCreditRefundAction" ADD CONSTRAINT "FinancialCreditRefundAction_companyId_branchId_returnId_fkey" FOREIGN KEY ("companyId", "branchId", "returnId") REFERENCES "FinancialCreditRefund"("companyId", "branchId", "returnId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCreditRefundAction" ADD CONSTRAINT "FinancialCreditRefundAction_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalOffset" ADD CONSTRAINT "FinancialExternalOffset_companyId_branchId_sourceSaleId_so_fkey" FOREIGN KEY ("companyId", "branchId", "sourceSaleId", "sourcePaymentId") REFERENCES "FinancialExternalReceivable"("companyId", "branchId", "saleId", "paymentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalOffset" ADD CONSTRAINT "FinancialExternalOffset_companyId_branchId_targetSaleId_ta_fkey" FOREIGN KEY ("companyId", "branchId", "targetSaleId", "targetPaymentId") REFERENCES "FinancialExternalReceivable"("companyId", "branchId", "saleId", "paymentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialExternalOffset" ADD CONSTRAINT "FinancialExternalOffset_companyId_branchId_reversalOfId_fkey" FOREIGN KEY ("companyId", "branchId", "reversalOfId") REFERENCES "FinancialExternalOffset"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "FinancialPosBackfill"
  ADD CONSTRAINT "FinancialPosBackfill_cursor" CHECK (
    ("cursorAt" IS NULL AND "cursorRank" IS NULL AND "cursorId" IS NULL AND processed = 0)
    OR ("cursorAt" IS NOT NULL AND "cursorRank" IS NOT NULL AND "cursorRank" BETWEEN 0 AND 3 AND "cursorId" IS NOT NULL AND processed > 0));
ALTER TABLE "FinancialOpeningItem"
  ADD CONSTRAINT "FinancialOpeningItem_amount" CHECK (amount BETWEEN 0 AND 9999999999999999.99 AND (amount = 0) = ("journalId" IS NULL));
ALTER TABLE "FinancialCreditRefund"
  ADD CONSTRAINT "FinancialCreditRefund_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99);
ALTER TABLE "FinancialCreditRefundAction"
  ADD CONSTRAINT "FinancialCreditRefundAction_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99);
ALTER TABLE "FinancialExternalOffset"
  ADD CONSTRAINT "FinancialExternalOffset_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99),
  ADD CONSTRAINT "FinancialExternalOffset_distinct" CHECK (("sourceSaleId","sourcePaymentId") <> ("targetSaleId","targetPaymentId")),
  ADD CONSTRAINT "FinancialExternalOffset_self" CHECK ("reversalOfId" IS DISTINCT FROM id);

-- Materialize return liabilities that were already posted by the previous integration.
INSERT INTO "FinancialCreditRefund" ("companyId","branchId","returnId","saleId",amount)
SELECT e."companyId",e."branchId",e."sourceId",e."saleId",sum(r.amount)-coalesce(e."creditReduction",0)
FROM "FinancialPosEvent" e
JOIN "PosRefund" r ON (r."companyId",r."branchId",r."returnId")=(e."companyId",e."branchId",e."sourceId")
WHERE e.kind='RETURN' AND e."journalId" IS NOT NULL AND r.kind='STORE_CREDIT' AND r.state='CONFIRMED'
GROUP BY e."companyId",e."branchId",e."sourceId",e."saleId",e."creditReduction"
HAVING sum(r.amount)>coalesce(e."creditReduction",0);

CREATE TRIGGER financial_opening_item_immutable BEFORE UPDATE OR DELETE ON "FinancialOpeningItem"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_credit_refund_immutable BEFORE UPDATE OR DELETE ON "FinancialCreditRefund"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_credit_refund_action_immutable BEFORE UPDATE OR DELETE ON "FinancialCreditRefundAction"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_external_offset_immutable BEFORE UPDATE OR DELETE ON "FinancialExternalOffset"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();

CREATE FUNCTION financial_credit_refund_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  liability numeric;
  allocated numeric;
BEGIN
  SELECT amount INTO STRICT liability FROM "FinancialCreditRefund"
  WHERE ("companyId","branchId","returnId")=(NEW."companyId",NEW."branchId",NEW."returnId") FOR UPDATE;
  SELECT coalesce(sum(a.amount),0) INTO allocated FROM "FinancialCreditRefundAction" a
  WHERE (a."companyId",a."branchId",a."returnId")=(NEW."companyId",NEW."branchId",NEW."returnId") AND NOT EXISTS (
    SELECT 1 FROM "FinancialJournal" j WHERE (j."companyId",j."branchId",j."reversalOfId")=(a."companyId",a."branchId",a."journalId")
  );
  IF NEW.amount + allocated > liability OR NOT EXISTS (SELECT 1 FROM "FinancialJournal" j
    WHERE (j."companyId",j."branchId",j.id)=(NEW."companyId",NEW."branchId",NEW."journalId") AND j.sealed
      AND (j."cashDate" IS NOT NULL)=(NEW.kind='PAYOUT')) THEN
    RAISE EXCEPTION 'Invalid credit refund application' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER financial_credit_refund_guard BEFORE INSERT ON "FinancialCreditRefundAction"
  FOR EACH ROW EXECUTE FUNCTION financial_credit_refund_guard();

CREATE FUNCTION financial_external_open(c uuid,b uuid,s uuid,p uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
 SELECT r.gross
 - coalesce((SELECT sum(x.gross) FROM "FinancialExternalReceipt" x WHERE
   (x."companyId",x."branchId",x."saleId",x."paymentId")=(c,b,s,p) AND x."reversedAt" IS NULL),0)
 - coalesce((SELECT sum(f.amount) FROM "PosRefund" f JOIN "FinancialPosEvent" e
   ON (e."companyId",e."branchId",e."sourceId")=(f."companyId",f."branchId",f.id)
   AND e.kind='EXTERNAL_REFUND' AND e."journalId" IS NOT NULL
   WHERE (f."companyId",f."branchId",f."saleId",f."paymentId")=(c,b,s,p)),0)
 + coalesce((SELECT sum(CASE WHEN x."reversalOfId" IS NULL THEN x.amount ELSE -x.amount END)
   FROM "FinancialExternalOffset" x WHERE (x."companyId",x."branchId",x."sourceSaleId",x."sourcePaymentId")=(c,b,s,p)),0)
 - coalesce((SELECT sum(CASE WHEN x."reversalOfId" IS NULL THEN x.amount ELSE -x.amount END)
   FROM "FinancialExternalOffset" x WHERE (x."companyId",x."branchId",x."targetSaleId",x."targetPaymentId")=(c,b,s,p)),0)
 FROM "FinancialExternalReceivable" r WHERE (r."companyId",r."branchId",r."saleId",r."paymentId")=(c,b,s,p);
$$;

CREATE FUNCTION financial_external_offset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  same_provider boolean;
BEGIN
  PERFORM id FROM "Company" WHERE id=NEW."companyId" FOR UPDATE;
  IF NEW."reversalOfId" IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "FinancialExternalOffset" x
      WHERE (x."companyId",x."branchId",x.id)=(NEW."companyId",NEW."branchId",NEW."reversalOfId") AND x."reversalOfId" IS NULL
      AND (x."sourceSaleId",x."sourcePaymentId",x."targetSaleId",x."targetPaymentId",x.amount)=
          (NEW."sourceSaleId",NEW."sourcePaymentId",NEW."targetSaleId",NEW."targetPaymentId",NEW.amount)) THEN RETURN NEW; END IF;
  ELSE
    SELECT p."providerId"=t."providerId" INTO same_provider FROM "PosPayment" p JOIN "PosPayment" t
    ON (t."companyId",t."branchId",t."saleId",t.id)=(NEW."companyId",NEW."branchId",NEW."targetSaleId",NEW."targetPaymentId")
    WHERE (p."companyId",p."branchId",p."saleId",p.id)=(NEW."companyId",NEW."branchId",NEW."sourceSaleId",NEW."sourcePaymentId");
    IF same_provider IS TRUE AND
      NEW.amount <= -financial_external_open(NEW."companyId",NEW."branchId",NEW."sourceSaleId",NEW."sourcePaymentId") AND
      NEW.amount <= financial_external_open(NEW."companyId",NEW."branchId",NEW."targetSaleId",NEW."targetPaymentId") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Invalid financial external compensation' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER financial_external_offset_guard BEFORE INSERT ON "FinancialExternalOffset"
  FOR EACH ROW EXECUTE FUNCTION financial_external_offset_guard();

CREATE OR REPLACE FUNCTION financial_external_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "Company" WHERE id=NEW."companyId" FOR UPDATE;
  IF TG_OP = 'INSERT' AND NEW."reversedAt" IS NULL
    AND NEW.gross <= financial_external_open(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId") THEN RETURN NEW;
  ELSIF TG_OP = 'UPDATE' AND OLD."reversedAt" IS NULL AND NEW."reversedAt" IS NOT NULL
    AND (to_jsonb(NEW)-'reversedAt')=(to_jsonb(OLD)-'reversedAt')
    AND EXISTS (SELECT 1 FROM "FinancialJournal" j WHERE
      (j."companyId",j."branchId",j."reversalOfId")=(NEW."companyId",NEW."branchId",NEW."journalId") AND j.sealed) THEN
    IF financial_external_open(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId") + NEW.gross > 0 AND
      EXISTS (SELECT 1 FROM "FinancialExternalOffset" x
        WHERE (x."companyId",x."branchId",x."sourceSaleId",x."sourcePaymentId")=(NEW."companyId",NEW."branchId",NEW."saleId",NEW."paymentId")
          AND x."reversalOfId" IS NULL AND NOT EXISTS (SELECT 1 FROM "FinancialExternalOffset" y
            WHERE (y."companyId",y."branchId",y."reversalOfId")=(x."companyId",x."branchId",x.id))) THEN
      RAISE EXCEPTION 'Reverse the existing offset before reversing the receipt' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Financial external settlement exceeds open balance or lacks a reversal' USING ERRCODE='23514';
END;
$$;

INSERT INTO "Permission" ("key") VALUES
 ('finance.pos.opening.import'), ('finance.credit_refunds.pay'), ('finance.credit_refunds.reverse'),
 ('finance.credit_refunds.reclassify'), ('finance.external.offset');

COMMIT;

