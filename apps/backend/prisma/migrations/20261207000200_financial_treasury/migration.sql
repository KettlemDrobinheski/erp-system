BEGIN;

-- CreateEnum
CREATE TYPE "FinancialTransferState" AS ENUM ('IN_TRANSIT', 'CONFIRMED', 'REVERSED');

-- CreateTable
CREATE TABLE "FinancialTransfer" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "categoryId" UUID NOT NULL,
    "sourceAccountId" UUID NOT NULL,
    "transitAccountId" UUID NOT NULL,
    "destinationAccountId" UUID NOT NULL,
    "dispatchJournalId" UUID NOT NULL,
    "arrivalJournalId" UUID,
    "state" "FinancialTransferState" NOT NULL DEFAULT 'IN_TRANSIT',

    CONSTRAINT "FinancialTransfer_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialEvidence" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "valueDate" DATE NOT NULL,
    "side" "FinancialSide" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "description" VARCHAR(240) NOT NULL,

    CONSTRAINT "FinancialEvidence_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialMatch" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "evidenceId" UUID NOT NULL,
    "journalId" UUID NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reversalOfId" UUID,

    CONSTRAINT "FinancialMatch_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateIndex
CREATE INDEX "FinancialTransfer_companyId_branchId_state_idx" ON "FinancialTransfer"("companyId", "branchId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTransfer_companyId_branchId_reference_key" ON "FinancialTransfer"("companyId", "branchId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTransfer_companyId_branchId_dispatchJournalId_key" ON "FinancialTransfer"("companyId", "branchId", "dispatchJournalId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTransfer_companyId_branchId_arrivalJournalId_key" ON "FinancialTransfer"("companyId", "branchId", "arrivalJournalId");

-- CreateIndex
CREATE INDEX "FinancialEvidence_companyId_branchId_accountId_valueDate_idx" ON "FinancialEvidence"("companyId", "branchId", "accountId", "valueDate");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialEvidence_companyId_branchId_accountId_reference_key" ON "FinancialEvidence"("companyId", "branchId", "accountId", "reference");

-- CreateIndex
CREATE INDEX "FinancialMatch_companyId_branchId_evidenceId_idx" ON "FinancialMatch"("companyId", "branchId", "evidenceId");

-- CreateIndex
CREATE INDEX "FinancialMatch_companyId_branchId_journalId_lineNumber_idx" ON "FinancialMatch"("companyId", "branchId", "journalId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialMatch_companyId_branchId_reversalOfId_key" ON "FinancialMatch"("companyId", "branchId", "reversalOfId");

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_branchId_sourceAccountId_fkey" FOREIGN KEY ("companyId", "branchId", "sourceAccountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_branchId_transitAccountId_fkey" FOREIGN KEY ("companyId", "branchId", "transitAccountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_branchId_destinationAccountId_fkey" FOREIGN KEY ("companyId", "branchId", "destinationAccountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_branchId_dispatchJournalId_fkey" FOREIGN KEY ("companyId", "branchId", "dispatchJournalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialTransfer" ADD CONSTRAINT "FinancialTransfer_companyId_branchId_arrivalJournalId_fkey" FOREIGN KEY ("companyId", "branchId", "arrivalJournalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialEvidence" ADD CONSTRAINT "FinancialEvidence_companyId_branchId_accountId_fkey" FOREIGN KEY ("companyId", "branchId", "accountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialMatch" ADD CONSTRAINT "FinancialMatch_companyId_branchId_evidenceId_fkey" FOREIGN KEY ("companyId", "branchId", "evidenceId") REFERENCES "FinancialEvidence"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialMatch" ADD CONSTRAINT "FinancialMatch_companyId_branchId_journalId_lineNumber_fkey" FOREIGN KEY ("companyId", "branchId", "journalId", "lineNumber") REFERENCES "FinancialLine"("companyId", "branchId", "journalId", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialMatch" ADD CONSTRAINT "FinancialMatch_companyId_branchId_reversalOfId_fkey" FOREIGN KEY ("companyId", "branchId", "reversalOfId") REFERENCES "FinancialMatch"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "FinancialTransfer"
  ADD CONSTRAINT "FinancialTransfer_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99),
  ADD CONSTRAINT "FinancialTransfer_distinct_accounts" CHECK ("sourceAccountId" <> "destinationAccountId" AND "transitAccountId" NOT IN ("sourceAccountId","destinationAccountId")),
  ADD CONSTRAINT "FinancialTransfer_arrival" CHECK ((state <> 'CONFIRMED' OR "arrivalJournalId" IS NOT NULL)
    AND (state <> 'IN_TRANSIT' OR "arrivalJournalId" IS NULL));
ALTER TABLE "FinancialEvidence"
  ADD CONSTRAINT "FinancialEvidence_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99);
ALTER TABLE "FinancialMatch"
  ADD CONSTRAINT "FinancialMatch_amount" CHECK (amount BETWEEN 0.01 AND 9999999999999999.99),
  ADD CONSTRAINT "FinancialMatch_not_self_reversal" CHECK ("reversalOfId" IS DISTINCT FROM id);

CREATE TRIGGER financial_evidence_immutable BEFORE UPDATE OR DELETE ON "FinancialEvidence"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_match_immutable BEFORE UPDATE OR DELETE ON "FinancialMatch"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_transfer_immutable_delete BEFORE DELETE ON "FinancialTransfer"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();

CREATE FUNCTION financial_transfer_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state = 'IN_TRANSIT' THEN RETURN NEW; END IF;
  ELSIF (to_jsonb(NEW) - ARRAY['state','arrivalJournalId']) = (to_jsonb(OLD) - ARRAY['state','arrivalJournalId']) AND (
    (OLD.state = 'IN_TRANSIT' AND NEW.state = 'CONFIRMED')
    OR (OLD.state IN ('IN_TRANSIT','CONFIRMED') AND NEW.state = 'REVERSED'
      AND NEW."arrivalJournalId" IS NOT DISTINCT FROM OLD."arrivalJournalId")) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid financial transfer transition' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER financial_transfer_transition BEFORE INSERT OR UPDATE ON "FinancialTransfer"
  FOR EACH ROW EXECUTE FUNCTION financial_transfer_transition();

CREATE FUNCTION financial_match_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  evidence "FinancialEvidence"%ROWTYPE;
  original "FinancialMatch"%ROWTYPE;
  posting "FinancialLine"%ROWTYPE;
  evidence_matched numeric;
  line_matched numeric;
BEGIN
  SELECT * INTO STRICT evidence FROM "FinancialEvidence"
  WHERE ("companyId","branchId",id) = (NEW."companyId",NEW."branchId",NEW."evidenceId") FOR UPDATE;
  SELECT * INTO STRICT posting FROM "FinancialLine"
  WHERE ("companyId","branchId","journalId","number") = (NEW."companyId",NEW."branchId",NEW."journalId",NEW."lineNumber") FOR UPDATE;

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT * INTO STRICT original FROM "FinancialMatch"
    WHERE ("companyId","branchId",id) = (NEW."companyId",NEW."branchId",NEW."reversalOfId");
    IF original."reversalOfId" IS NOT NULL OR
      (original."evidenceId",original."journalId",original."lineNumber",original.amount) IS DISTINCT FROM
      (NEW."evidenceId",NEW."journalId",NEW."lineNumber",NEW.amount) THEN
      RAISE EXCEPTION 'Invalid reconciliation reversal' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF evidence."accountId" IS DISTINCT FROM posting."accountId" OR evidence.side <> posting.side
    OR NOT EXISTS (SELECT 1 FROM "FinancialJournal" j
        WHERE (j."companyId",j."branchId",j.id) = (NEW."companyId",NEW."branchId",NEW."journalId")
          AND j.sealed AND j."cashDate" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "FinancialJournal" j
        WHERE (j."companyId",j."branchId",j."reversalOfId") = (NEW."companyId",NEW."branchId",NEW."journalId")) THEN
    RAISE EXCEPTION 'Incompatible reconciliation line' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(sum(CASE WHEN m."reversalOfId" IS NULL THEN m.amount ELSE -m.amount END)
      FILTER (WHERE m."evidenceId" = NEW."evidenceId"),0),
    coalesce(sum(CASE WHEN m."reversalOfId" IS NULL THEN m.amount ELSE -m.amount END)
      FILTER (WHERE (m."journalId",m."lineNumber") = (NEW."journalId",NEW."lineNumber")),0)
  INTO evidence_matched,line_matched
  FROM "FinancialMatch" m WHERE (m."companyId",m."branchId") = (NEW."companyId",NEW."branchId")
    AND (m."evidenceId"=NEW."evidenceId" OR (m."journalId",m."lineNumber")=(NEW."journalId",NEW."lineNumber"));
  IF evidence_matched + NEW.amount > evidence.amount OR line_matched + NEW.amount > posting.amount THEN
    RAISE EXCEPTION 'Reconciliation exceeds available amount' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER financial_match_guard BEFORE INSERT ON "FinancialMatch"
  FOR EACH ROW EXECUTE FUNCTION financial_match_guard();

INSERT INTO "Permission" ("key") VALUES
 ('finance.transfers.read'), ('finance.transfers.dispatch'), ('finance.transfers.confirm'), ('finance.transfers.reverse'),
 ('finance.reconciliation.read'), ('finance.reconciliation.evidence'), ('finance.reconciliation.match'), ('finance.reconciliation.reverse');

COMMIT;

