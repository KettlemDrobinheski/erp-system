-- VOLATILE is essential: each statement must see commits made while waiting
-- for the preceding lock under READ COMMITTED. Never fold these into one CTE.
CREATE FUNCTION "admit_pos_command"(
  p_company uuid, p_branch uuid, p_key text, p_resource text, p_target uuid, p_exclusive boolean
) RETURNS TABLE (
  previous_actor uuid, previous_hash text, previous_result jsonb, granular boolean,
  locked_sale "PosSale", session_operator uuid, session_state text, terminal_id uuid, latest integer
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER AS $$
DECLARE
  gate bigint;
  wanted_session uuid;
BEGIN
  -- The caller already holds Company FOR SHARE and revalidated RBAC and session.
  IF NOT EXISTS (
    SELECT 1 FROM "Branch" WHERE "companyId" = p_company AND id = p_branch AND "disabledAt" IS NULL
  ) THEN RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('erp.pos.command:' || p_company::text || ':' || p_key, 0));
  SELECT c."actorId", c.fingerprint, c.result INTO previous_actor, previous_hash, previous_result
    FROM "PosCommand" c WHERE c."companyId" = p_company AND c.key = p_key;
  IF FOUND THEN
    RETURN NEXT;
    RETURN;
  END IF;

  granular := false;
  IF p_resource = 'sequence' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('erp.pos.sequence:' || p_company::text || ':' || p_branch::text, 0));
    SELECT max(s.number) INTO latest FROM "PosSale" s
      WHERE s."companyId" = p_company AND s."branchId" = p_branch;
    wanted_session := p_target;
  ELSE
    IF p_resource = 'stock' THEN
      SELECT NOT p_exclusive AND EXISTS (
        SELECT 1 FROM "PosSale" s WHERE (s."companyId", s."branchId", s.id) = (p_company, p_branch, p_target)
          AND s."customerId" IS NULL
      ) AND EXISTS (
        SELECT 1 FROM "StockLocation" l WHERE (l."companyId", l."branchId") = (p_company, p_branch)
          AND l."isDefault" AND l."disabledAt" IS NULL
      ) AND NOT EXISTS (
        SELECT 1 FROM "PosCreditReservation" r WHERE (r."companyId", r."branchId", r."saleId") = (p_company, p_branch, p_target)
          AND r."releasedAt" IS NULL AND r."consumedAt" IS NULL
      ) INTO granular;
      gate := hashtextextended('erp.pos.stock:' || p_company::text, 0);
      IF granular THEN
        PERFORM pg_advisory_xact_lock_shared(gate);
      ELSE
        PERFORM pg_advisory_xact_lock(gate);
      END IF;
    ELSIF p_resource IS DISTINCT FROM 'payment' THEN
      RAISE EXCEPTION 'Invalid POS resource';
    END IF;

    SELECT s.* INTO locked_sale FROM "PosSale" s
      WHERE (s."companyId", s."branchId", s.id) = (p_company, p_branch, p_target)
      FOR UPDATE;
    wanted_session := locked_sale."sessionId";
  END IF;

  SELECT t."operatorId", t.state::text, t."terminalId"
    INTO session_operator, session_state, terminal_id FROM "PosSession" t
    WHERE (t."companyId", t."branchId", t.id) = (p_company, p_branch, wanted_session);
  RETURN NEXT;
END;
$$;
