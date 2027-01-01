-- Payments recorded by hand before this migration get the key that lets a
-- statement import recognize them.
UPDATE bank_transactions t SET match_key = c.payment_reference
  FROM reconciliation_matches m JOIN commitments c ON c.id = m.commitment_id
  WHERE m.bank_transaction_id = t.id AND t.fingerprint LIKE 'manual:%';
--> statement-breakpoint

-- A wire can never be matched for more than it was worth. The row lock makes
-- concurrent matches against one wire queue up.
CREATE FUNCTION check_match_within_wire() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  wire bank_transactions;
  matched numeric;
BEGIN
  SELECT * INTO wire FROM bank_transactions WHERE id = NEW.bank_transaction_id FOR UPDATE;
  IF wire.duplicate_of_id IS NOT NULL THEN
    RAISE EXCEPTION 'bank transaction % is a duplicate and cannot be matched', wire.id;
  END IF;
  IF sign(NEW.amount) <> sign(wire.amount) THEN
    RAISE EXCEPTION 'match of % has the opposite sign to bank transaction % (%)', NEW.amount, wire.id, wire.amount;
  END IF;
  SELECT coalesce(sum(amount), 0) + NEW.amount INTO matched
    FROM reconciliation_matches WHERE bank_transaction_id = wire.id;
  IF abs(matched) > abs(wire.amount) THEN
    RAISE EXCEPTION 'matches of % exceed bank transaction % (%)', matched, wire.id, wire.amount;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER within_wire BEFORE INSERT ON reconciliation_matches
  FOR EACH ROW EXECUTE FUNCTION check_match_within_wire();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_matches
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
--> statement-breakpoint

-- What the bank said never changes; only how we classified it does.
CREATE FUNCTION protect_bank_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  original bank_transactions;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank transactions cannot be deleted';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.amount, NEW.posted_on, NEW.description, NEW.fingerprint, NEW.import_id, NEW.match_key)
      IS DISTINCT FROM (OLD.amount, OLD.posted_on, OLD.description, OLD.fingerprint, OLD.import_id, OLD.match_key) THEN
    RAISE EXCEPTION 'bank transaction % is immutable', OLD.id;
  END IF;
  IF NEW.duplicate_of_id IS NOT NULL THEN
    SELECT * INTO original FROM bank_transactions WHERE id = NEW.duplicate_of_id;
    IF original.match_key IS NULL OR original.amount <> NEW.amount THEN
      RAISE EXCEPTION 'bank transaction % can only duplicate a manual entry for the same amount', NEW.id;
    END IF;
    IF EXISTS (SELECT 1 FROM reconciliation_matches WHERE bank_transaction_id = NEW.id) THEN
      RAISE EXCEPTION 'bank transaction % is already matched', NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_statement BEFORE INSERT OR UPDATE OR DELETE ON bank_transactions
  FOR EACH ROW EXECUTE FUNCTION protect_bank_transaction();
