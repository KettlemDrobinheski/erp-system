BEGIN;

-- CreateEnum
CREATE TYPE "FinancialNature" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "FinancialAccountKind" AS ENUM ('CASH', 'BANK', 'CLEARING', 'IN_TRANSIT');

-- CreateEnum
CREATE TYPE "FinancialSide" AS ENUM ('DEBIT', 'CREDIT');

-- CreateTable
CREATE TABLE "FinancialCutover" (
    "companyId" UUID NOT NULL,
    "cutoverDate" DATE NOT NULL,

    CONSTRAINT "FinancialCutover_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "FinancialCategory" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "nature" "FinancialNature" NOT NULL,
    "postable" BOOLEAN NOT NULL,
    "parentId" UUID,

    CONSTRAINT "FinancialCategory_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "FinancialCostCenter" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,

    CONSTRAINT "FinancialCostCenter_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "FinancialAccount" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "FinancialAccountKind" NOT NULL,

    CONSTRAINT "FinancialAccount_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialJournal" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "competenceDate" DATE NOT NULL,
    "cashDate" DATE,
    "description" VARCHAR(240) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sealed" BOOLEAN NOT NULL DEFAULT false,
    "reversalOfId" UUID,

    CONSTRAINT "FinancialJournal_pkey" PRIMARY KEY ("companyId","branchId","id")
);

-- CreateTable
CREATE TABLE "FinancialLine" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "journalId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "categoryId" UUID NOT NULL,
    "costCenterId" UUID,
    "accountId" UUID,
    "side" "FinancialSide" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "FinancialLine_pkey" PRIMARY KEY ("companyId","branchId","journalId","number")
);

-- CreateTable
CREATE TABLE "FinancialCommand" (
    "companyId" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "actorId" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "FinancialCommand_pkey" PRIMARY KEY ("companyId","key")
);

-- CreateIndex
CREATE INDEX "FinancialCategory_companyId_parentId_idx" ON "FinancialCategory"("companyId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialCategory_companyId_code_key" ON "FinancialCategory"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialCostCenter_companyId_code_key" ON "FinancialCostCenter"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialAccount_companyId_branchId_code_key" ON "FinancialAccount"("companyId", "branchId", "code");

-- CreateIndex
CREATE INDEX "FinancialJournal_companyId_branchId_competenceDate_id_idx" ON "FinancialJournal"("companyId", "branchId", "competenceDate", "id");

-- CreateIndex
CREATE INDEX "FinancialJournal_companyId_branchId_cashDate_id_idx" ON "FinancialJournal"("companyId", "branchId", "cashDate", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialJournal_companyId_branchId_reversalOfId_key" ON "FinancialJournal"("companyId", "branchId", "reversalOfId");

-- CreateIndex
CREATE INDEX "FinancialLine_companyId_categoryId_idx" ON "FinancialLine"("companyId", "categoryId");

-- CreateIndex
CREATE INDEX "FinancialLine_companyId_costCenterId_idx" ON "FinancialLine"("companyId", "costCenterId");

-- CreateIndex
CREATE INDEX "FinancialLine_companyId_branchId_accountId_idx" ON "FinancialLine"("companyId", "branchId", "accountId");

-- AddForeignKey
ALTER TABLE "FinancialCutover" ADD CONSTRAINT "FinancialCutover_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCategory" ADD CONSTRAINT "FinancialCategory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCategory" ADD CONSTRAINT "FinancialCategory_companyId_parentId_fkey" FOREIGN KEY ("companyId", "parentId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCostCenter" ADD CONSTRAINT "FinancialCostCenter_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialAccount" ADD CONSTRAINT "FinancialAccount_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialJournal" ADD CONSTRAINT "FinancialJournal_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialJournal" ADD CONSTRAINT "FinancialJournal_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialJournal" ADD CONSTRAINT "FinancialJournal_companyId_branchId_reversalOfId_fkey" FOREIGN KEY ("companyId", "branchId", "reversalOfId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialLine" ADD CONSTRAINT "FinancialLine_companyId_branchId_journalId_fkey" FOREIGN KEY ("companyId", "branchId", "journalId") REFERENCES "FinancialJournal"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialLine" ADD CONSTRAINT "FinancialLine_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "FinancialCategory"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialLine" ADD CONSTRAINT "FinancialLine_companyId_costCenterId_fkey" FOREIGN KEY ("companyId", "costCenterId") REFERENCES "FinancialCostCenter"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialLine" ADD CONSTRAINT "FinancialLine_companyId_branchId_accountId_fkey" FOREIGN KEY ("companyId", "branchId", "accountId") REFERENCES "FinancialAccount"("companyId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCommand" ADD CONSTRAINT "FinancialCommand_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCommand" ADD CONSTRAINT "FinancialCommand_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Protect the journal independently of application validation.
ALTER TABLE "FinancialLine"
  ADD CONSTRAINT "FinancialLine_amount_positive" CHECK ("amount" > 0 AND "amount" <= 9999999999999999.99),
  ADD CONSTRAINT "FinancialLine_number_range" CHECK ("number" BETWEEN 1 AND 100);

ALTER TABLE "FinancialJournal"
  ADD CONSTRAINT "FinancialJournal_not_self_reversal" CHECK ("reversalOfId" IS DISTINCT FROM "id");

CREATE FUNCTION financial_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Financial history is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER financial_cutover_immutable BEFORE UPDATE OR DELETE ON "FinancialCutover"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_command_immutable BEFORE UPDATE OR DELETE ON "FinancialCommand"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_line_immutable BEFORE UPDATE OR DELETE ON "FinancialLine"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_category_immutable BEFORE UPDATE OR DELETE ON "FinancialCategory"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_account_immutable BEFORE UPDATE OR DELETE ON "FinancialAccount"
  FOR EACH ROW EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_cutover_no_truncate BEFORE TRUNCATE ON "FinancialCutover"
  FOR EACH STATEMENT EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_command_no_truncate BEFORE TRUNCATE ON "FinancialCommand"
  FOR EACH STATEMENT EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_journal_no_truncate BEFORE TRUNCATE ON "FinancialJournal"
  FOR EACH STATEMENT EXECUTE FUNCTION financial_reject_change();
CREATE TRIGGER financial_line_no_truncate BEFORE TRUNCATE ON "FinancialLine"
  FOR EACH STATEMENT EXECUTE FUNCTION financial_reject_change();

CREATE FUNCTION financial_check_category_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."parentId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "FinancialCategory" p
    WHERE p."companyId" = NEW."companyId" AND p.id = NEW."parentId"
      AND NOT p.postable AND p.nature = NEW.nature
  ) THEN
    RAISE EXCEPTION 'Invalid financial category parent' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER financial_category_parent BEFORE INSERT ON "FinancialCategory"
  FOR EACH ROW EXECUTE FUNCTION financial_check_category_parent();

CREATE FUNCTION financial_guard_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NOT NEW.sealed THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NOT OLD.sealed AND NEW.sealed AND (to_jsonb(OLD) - 'sealed') = (to_jsonb(NEW) - 'sealed') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Financial journal is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER financial_journal_guard BEFORE INSERT OR UPDATE OR DELETE ON "FinancialJournal"
  FOR EACH ROW EXECUTE FUNCTION financial_guard_journal();

CREATE FUNCTION financial_guard_line_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  is_sealed boolean;
BEGIN
  SELECT sealed INTO is_sealed FROM "FinancialJournal"
  WHERE "companyId" = NEW."companyId" AND "branchId" = NEW."branchId" AND id = NEW."journalId"
  FOR UPDATE;
  IF is_sealed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Financial journal is sealed or unavailable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "FinancialCategory" c WHERE c."companyId" = NEW."companyId" AND c.id = NEW."categoryId"
      AND c.postable AND (NEW."accountId" IS NULL OR c.nature = 'ASSET')
  ) THEN
    RAISE EXCEPTION 'Invalid financial account classification' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER financial_line_insert BEFORE INSERT ON "FinancialLine"
  FOR EACH ROW EXECUTE FUNCTION financial_guard_line_insert();

CREATE FUNCTION financial_check_journal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  journal "FinancialJournal"%ROWTYPE;
  original "FinancialJournal"%ROWTYPE;
  cutover date;
  today date;
  line_count integer;
  balance numeric;
  uses_cash boolean;
BEGIN
  SELECT * INTO STRICT journal FROM "FinancialJournal"
  WHERE "companyId" = NEW."companyId" AND "branchId" = NEW."branchId" AND id = NEW.id;

  SELECT "cutoverDate" INTO cutover FROM "FinancialCutover" WHERE "companyId" = journal."companyId";
  SELECT (CURRENT_TIMESTAMP AT TIME ZONE "timeZone")::date INTO today FROM "Company" WHERE id = journal."companyId";

  SELECT count(*), sum(CASE WHEN l.side = 'DEBIT' THEN l.amount ELSE -l.amount END),
    coalesce(bool_or(a.kind IN ('CASH', 'BANK')), false)
  INTO line_count, balance, uses_cash
  FROM "FinancialLine" l LEFT JOIN "FinancialAccount" a
    ON (a."companyId", a."branchId", a.id) = (l."companyId", l."branchId", l."accountId")
  WHERE (l."companyId", l."branchId", l."journalId") = (journal."companyId", journal."branchId", journal.id);

  IF NOT journal.sealed OR line_count < 2 OR balance <> 0
    OR cutover IS NULL OR journal."competenceDate" < cutover OR journal."cashDate" < cutover
    OR journal."cashDate" > today OR (journal."cashDate" IS NOT NULL) <> uses_cash THEN
    RAISE EXCEPTION 'Unbalanced, unsealed or invalid financial journal' USING ERRCODE = '23514';
  END IF;

  IF journal."reversalOfId" IS NOT NULL THEN
    SELECT * INTO STRICT original FROM "FinancialJournal"
    WHERE "companyId" = journal."companyId" AND "branchId" = journal."branchId" AND id = journal."reversalOfId";
    IF NOT original.sealed OR original."reversalOfId" IS NOT NULL
      OR journal."competenceDate" < original."competenceDate"
      OR (journal."cashDate" IS NULL) <> (original."cashDate" IS NULL)
      OR journal."cashDate" < original."cashDate"
      OR EXISTS (
        SELECT 1 FROM
          (SELECT * FROM "FinancialLine" WHERE ("companyId", "branchId", "journalId") =
            (journal."companyId", journal."branchId", journal.id)) n
        FULL JOIN
          (SELECT * FROM "FinancialLine" WHERE ("companyId", "branchId", "journalId") =
            (original."companyId", original."branchId", original.id)) o USING ("number")
        WHERE n."number" IS NULL OR o."number" IS NULL OR n.side = o.side
          OR (n.amount, n."categoryId", n."costCenterId", n."accountId")
             IS DISTINCT FROM (o.amount, o."categoryId", o."costCenterId", o."accountId")
      ) THEN
      RAISE EXCEPTION 'Invalid financial journal reversal' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER financial_journal_balanced AFTER INSERT ON "FinancialJournal"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION financial_check_journal();

INSERT INTO "Permission" ("key") VALUES
  ('finance.cutover.read'), ('finance.cutover.manage'),
  ('finance.catalog.read'), ('finance.catalog.manage'),
  ('finance.accounts.read'), ('finance.accounts.manage'),
  ('finance.journal.read'), ('finance.journal.post'), ('finance.journal.reverse'),
  ('finance.audit.read');

COMMIT;

