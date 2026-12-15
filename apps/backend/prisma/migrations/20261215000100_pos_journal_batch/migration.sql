-- Keep three distinct statements: the line guard must see open journals and
-- deferred balance checks must see the completed, sealed entries at commit.
CREATE FUNCTION "post_sale_journals"(
  company_id uuid, branch_id uuid, actor_id uuid, posting_date date, entries jsonb
) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  inserted_ids uuid[];
  sealed_count integer;
BEGIN
  WITH headers AS (
    INSERT INTO "FinancialJournal"
      ("companyId", "branchId", id, "actorId", "competenceDate", "cashDate", description)
    SELECT company_id, branch_id, j.id, actor_id, posting_date,
           CASE WHEN j.cash THEN posting_date END, j.description
    FROM jsonb_to_recordset(entries) AS j(id uuid, cash boolean, description text)
    RETURNING id
  )
  SELECT array_agg(id) INTO inserted_ids FROM headers;

  INSERT INTO "FinancialLine"
    ("companyId", "branchId", "journalId", number, side, amount, "categoryId", "costCenterId", "accountId")
  SELECT company_id, branch_id, j.id, l.number, l.side, l.amount, l."categoryId", l."costCenterId", l."accountId"
  FROM jsonb_to_recordset(entries) AS j(id uuid, lines jsonb)
  CROSS JOIN LATERAL jsonb_to_recordset(j.lines) AS l(
    number integer, side "FinancialSide", amount numeric, "categoryId" uuid, "costCenterId" uuid, "accountId" uuid
  );

  UPDATE "FinancialJournal" SET sealed = true
  WHERE "companyId" = company_id AND "branchId" = branch_id AND id = ANY(inserted_ids) AND NOT sealed;
  GET DIAGNOSTICS sealed_count = ROW_COUNT;
  RETURN sealed_count;
END;
$$;
