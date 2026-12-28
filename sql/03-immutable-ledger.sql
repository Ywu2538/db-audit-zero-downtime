-- Module 4 · Immutable Financial Audit Ledger & SHA-256 Hash Chain Columns + Guard Trigger

ALTER TABLE payment_ledger
  ADD COLUMN IF NOT EXISTS entry_type VARCHAR(16) NOT NULL DEFAULT 'CREDIT',
  ADD COLUMN IF NOT EXISTS ref_entry_id BIGINT NULL REFERENCES payment_ledger(id),
  ADD COLUMN IF NOT EXISTS prev_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS row_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS reason TEXT;

CREATE OR REPLACE FUNCTION prevent_ledger_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.row_hash IS NULL
     AND NEW.row_hash IS NOT NULL
     AND NEW.prev_hash IS NOT NULL
     AND NEW.id = OLD.id
     AND NEW.order_id = OLD.order_id
     AND NEW.amount_cents = OLD.amount_cents
     AND NEW.entry_type = OLD.entry_type
     AND NEW.ref_entry_id IS NOT DISTINCT FROM OLD.ref_entry_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE_AUDIT_VIOLATION: payment_ledger forbids physical %', TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payment_ledger_immutable ON payment_ledger;
CREATE TRIGGER trg_payment_ledger_immutable
  BEFORE UPDATE OR DELETE ON payment_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
