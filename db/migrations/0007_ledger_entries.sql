-- Append-only double-entry ledger + deferred balance constraint triggers

CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  transfer_id uuid NOT NULL REFERENCES transfers(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  amount bigint NOT NULL CHECK (amount <> 0),
  balance_after bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT one_entry_per_account_per_transfer UNIQUE (transfer_id, account_id)
);

CREATE INDEX ledger_account_history ON ledger_entries (account_id, created_at DESC, id DESC);
CREATE INDEX ledger_transfer_idx ON ledger_entries (transfer_id);

CREATE TRIGGER trg_ledger_entries_forbid_row
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER trg_ledger_entries_forbid_truncate
  BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE OR REPLACE FUNCTION verify_ledger_entries_for_transfer()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  t_row transfers%ROWTYPE;
  entry_count int;
  entry_sum bigint;
  debit_amt bigint;
  credit_amt bigint;
BEGIN
  SELECT * INTO t_row FROM transfers WHERE id = NEW.transfer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer % not found for ledger entry', NEW.transfer_id;
  END IF;

  IF t_row.status <> 'SUCCESSFUL' THEN
    RAISE EXCEPTION 'Ledger entries require transfer % to be SUCCESSFUL (got %)', t_row.id, t_row.status;
  END IF;

  SELECT COUNT(*), COALESCE(SUM(amount), 0)
  INTO entry_count, entry_sum
  FROM ledger_entries
  WHERE transfer_id = NEW.transfer_id;

  IF entry_count <> 2 OR entry_sum <> 0 THEN
    RAISE EXCEPTION 'Transfer % ledger entries must have count=2 and sum=0 (got count=%, sum=%)',
      NEW.transfer_id, entry_count, entry_sum;
  END IF;

  SELECT amount INTO debit_amt
  FROM ledger_entries
  WHERE transfer_id = NEW.transfer_id AND account_id = t_row.from_account_id;

  SELECT amount INTO credit_amt
  FROM ledger_entries
  WHERE transfer_id = NEW.transfer_id AND account_id = t_row.to_account_id;

  IF debit_amt IS DISTINCT FROM -t_row.amount OR credit_amt IS DISTINCT FROM t_row.amount THEN
    RAISE EXCEPTION 'Transfer % ledger amounts do not match transfer accounts/amount', NEW.transfer_id;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_ledger_entries_for_transfer();

CREATE OR REPLACE FUNCTION verify_transfer_successful_has_ledger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  entry_count int;
  entry_sum bigint;
BEGIN
  IF NEW.status = 'SUCCESSFUL' THEN
    SELECT COUNT(*), COALESCE(SUM(amount), 0)
    INTO entry_count, entry_sum
    FROM ledger_entries
    WHERE transfer_id = NEW.id;

    IF entry_count <> 2 OR entry_sum <> 0 THEN
      RAISE EXCEPTION 'SUCCESSFUL transfer % must have exactly 2 balanced ledger entries (got count=%, sum=%)',
        NEW.id, entry_count, entry_sum;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_transfers_successful_has_ledger
  AFTER UPDATE ON transfers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_transfer_successful_has_ledger();
