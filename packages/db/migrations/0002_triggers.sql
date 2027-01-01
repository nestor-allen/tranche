-- ── Append-only tables ──────────────────────────────────────────────
CREATE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON journal_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON commitment_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON accreditation_certifications
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint

-- ── Balanced journal entries ────────────────────────────────────────
-- Deferred to commit so lines can be inserted one at a time. Attached to both
-- tables so that a journal entry with no lines is rejected as well.
CREATE FUNCTION check_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_id uuid;
  line_count bigint;
  balance numeric;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    entry_id := NEW.id;
  ELSE
    entry_id := NEW.journal_entry_id;
  END IF;
  SELECT count(*), coalesce(sum(amount), 0) INTO line_count, balance
    FROM ledger_entries WHERE journal_entry_id = entry_id;
  IF line_count < 2 OR balance <> 0 THEN
    RAISE EXCEPTION 'journal entry % is unbalanced: % line(s), balance %', entry_id, line_count, balance;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();
--> statement-breakpoint

-- Adding balanced lines to an old entry would still rewrite history. now() is the
-- transaction start time, so it equals created_at only in the creating transaction.
CREATE FUNCTION check_journal_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND created_at <> now()) THEN
    RAISE EXCEPTION 'journal entry % is already posted', NEW.journal_entry_id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_open BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION check_journal_open();
--> statement-breakpoint

-- ── Distributions ───────────────────────────────────────────────────
-- Once finalized, only FINAL -> PAID is allowed.
CREATE FUNCTION protect_distribution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'DRAFT' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- Generated columns are not computed yet in a BEFORE trigger, so leave net_proceeds out.
  IF TG_OP = 'UPDATE' AND OLD.status = 'FINAL' AND NEW.status = 'PAID'
     AND to_jsonb(NEW) - 'status' - 'net_proceeds' = to_jsonb(OLD) - 'status' - 'net_proceeds' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'distribution % is finalized', OLD.id;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_finalized BEFORE UPDATE OR DELETE ON distributions
  FOR EACH ROW EXECUTE FUNCTION protect_distribution();
--> statement-breakpoint

-- Locking the parent row stops an allocation edit racing with finalization.
CREATE FUNCTION protect_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_status distribution_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO parent_status FROM distributions WHERE id = OLD.distribution_id FOR UPDATE;
    IF parent_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'distribution % is finalized', OLD.distribution_id;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT status INTO parent_status FROM distributions WHERE id = NEW.distribution_id FOR UPDATE;
    IF parent_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'distribution % is finalized', NEW.distribution_id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_finalized BEFORE INSERT OR UPDATE OR DELETE ON distribution_allocations
  FOR EACH ROW EXECUTE FUNCTION protect_allocations();
--> statement-breakpoint

CREATE FUNCTION check_distribution_paid_out() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allocated numeric;
BEGIN
  IF NEW.status <> 'DRAFT' THEN
    SELECT coalesce(sum(amount), 0) INTO allocated
      FROM distribution_allocations WHERE distribution_id = NEW.id;
    IF allocated <> NEW.net_proceeds THEN
      RAISE EXCEPTION 'distribution % allocates % of % net proceeds', NEW.id, allocated, NEW.net_proceeds;
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER fully_allocated AFTER INSERT OR UPDATE ON distributions
  FOR EACH ROW EXECUTE FUNCTION check_distribution_paid_out();
