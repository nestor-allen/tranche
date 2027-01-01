-- Every commitment status change must be committed together with its audit event.
-- The state machine has no cycles, so each (from, to) pair happens at most once.
CREATE FUNCTION check_commitment_audited() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous commitment_status;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = OLD.status THEN RETURN NULL; END IF;
    previous := OLD.status;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM commitment_events
    WHERE commitment_id = NEW.id AND from_status IS NOT DISTINCT FROM previous AND to_status = NEW.status
  ) THEN
    RAISE EXCEPTION 'commitment % changed to % without an audit event', NEW.id, NEW.status;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER audited AFTER INSERT OR UPDATE ON commitments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_commitment_audited();
