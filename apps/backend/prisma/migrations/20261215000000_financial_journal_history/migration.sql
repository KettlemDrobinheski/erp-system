-- Partial index managed in SQL. Unsealed journals enter the index only at sealing.
CREATE INDEX "FinancialJournal_sealed_history_idx"
ON "FinancialJournal" ("companyId", "branchId", "competenceDate" DESC, "id" ASC)
WHERE sealed;
