-- Transfers table: state machine, idempotency uniqueness, and type validation

CREATE TABLE transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('TOP_UP', 'MERCHANT_PAYMENT', 'P2P', 'REFUND')),
  from_account_id uuid NOT NULL REFERENCES accounts(id),
  to_account_id uuid NOT NULL REFERENCES accounts(id),
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'CREATED'
    CHECK (status IN ('CREATED', 'PENDING', 'SUCCESSFUL', 'FAILED')),
  failure_reason text CHECK (failure_reason IN (
    'INSUFFICIENT_FUNDS', 'DAILY_LIMIT_EXCEEDED', 'SENDER_BLOCKED', 'TIMEOUT'
  )),
  reverses_transfer_id uuid REFERENCES transfers(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  request_hash text NOT NULL,
  initiated_by uuid NOT NULL REFERENCES users(id),
  reference text CHECK (length(reference) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT no_self_transfer  CHECK (from_account_id <> to_account_id),
  CONSTRAINT reason_iff_failed CHECK ((status = 'FAILED') = (failure_reason IS NOT NULL)),
  CONSTRAINT refund_has_target CHECK ((type = 'REFUND') = (reverses_transfer_id IS NOT NULL)),
  CONSTRAINT one_key_per_sender UNIQUE (from_account_id, idempotency_key)
);

CREATE UNIQUE INDEX one_live_refund_per_original
  ON transfers (reverses_transfer_id) WHERE type = 'REFUND' AND status <> 'FAILED';

CREATE INDEX transfers_from_hist ON transfers (from_account_id, created_at DESC, id DESC);
CREATE INDEX transfers_to_hist   ON transfers (to_account_id, created_at DESC, id DESC);
CREATE INDEX transfers_stuck     ON transfers (updated_at) WHERE status IN ('CREATED', 'PENDING');
CREATE INDEX transfers_reverses  ON transfers (reverses_transfer_id) WHERE reverses_transfer_id IS NOT NULL;
CREATE INDEX transfers_initiated_by ON transfers (initiated_by);

CREATE OR REPLACE FUNCTION validate_transfer_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  from_type text;
  to_type text;
  orig_transfer transfers%ROWTYPE;
BEGIN
  IF NEW.status <> 'CREATED' THEN
    RAISE EXCEPTION 'New transfers must start in CREATED status';
  END IF;

  SELECT type INTO from_type FROM accounts WHERE id = NEW.from_account_id;
  SELECT type INTO to_type FROM accounts WHERE id = NEW.to_account_id;

  IF from_type IS NULL OR to_type IS NULL THEN
    RAISE EXCEPTION 'Both from_account_id and to_account_id must exist';
  END IF;

  IF to_type = 'SYSTEM' THEN
    RAISE EXCEPTION 'Transfers to the SYSTEM account are forbidden';
  END IF;

  IF NEW.type = 'TOP_UP' THEN
    IF from_type <> 'SYSTEM' THEN
      RAISE EXCEPTION 'TOP_UP transfers must originate from the SYSTEM account';
    END IF;
  ELSIF NEW.type = 'MERCHANT_PAYMENT' THEN
    IF from_type = 'SYSTEM' OR to_type <> 'MERCHANT' THEN
      RAISE EXCEPTION 'MERCHANT_PAYMENT requires non-SYSTEM sender and MERCHANT recipient';
    END IF;
  ELSIF NEW.type = 'P2P' THEN
    IF from_type = 'SYSTEM' OR to_type <> 'USER' THEN
      RAISE EXCEPTION 'P2P requires USER/MERCHANT sender and USER recipient';
    END IF;
  ELSIF NEW.type = 'REFUND' THEN
    SELECT * INTO orig_transfer FROM transfers WHERE id = NEW.reverses_transfer_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Original transfer % not found for REFUND', NEW.reverses_transfer_id;
    END IF;
    IF orig_transfer.status <> 'SUCCESSFUL' THEN
      RAISE EXCEPTION 'Only SUCCESSFUL transfers can be refunded';
    END IF;
    IF orig_transfer.type NOT IN ('P2P', 'MERCHANT_PAYMENT') THEN
      RAISE EXCEPTION 'Only P2P and MERCHANT_PAYMENT transfers can be refunded';
    END IF;
    IF NEW.from_account_id <> orig_transfer.to_account_id
       OR NEW.to_account_id <> orig_transfer.from_account_id
       OR NEW.amount <> orig_transfer.amount THEN
      RAISE EXCEPTION 'REFUND accounts and amount must mirror the original transfer';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_transfer_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.from_account_id IS DISTINCT FROM OLD.from_account_id
     OR NEW.to_account_id IS DISTINCT FROM OLD.to_account_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.reverses_transfer_id IS DISTINCT FROM OLD.reverses_transfer_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
     OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by
     OR NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable columns on transfers cannot be modified';
  END IF;

  IF OLD.status = 'CREATED' AND NEW.status IN ('PENDING', 'FAILED') THEN
    RETURN NEW;
  ELSIF OLD.status = 'PENDING' AND NEW.status IN ('SUCCESSFUL', 'FAILED') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Illegal transfer status transition: % -> %', OLD.status, NEW.status;
END;
$$;

CREATE TRIGGER trg_01_transfers_validate_insert
  BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION validate_transfer_insert();

CREATE TRIGGER trg_02_transfers_validate_update
  BEFORE UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION validate_transfer_update();

CREATE TRIGGER trg_03_transfers_updated_at
  BEFORE UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_04_transfers_forbid_delete
  BEFORE DELETE ON transfers
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
