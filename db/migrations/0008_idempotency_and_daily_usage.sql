-- Idempotency response cache (24h TTL) and IST daily limit tracking

CREATE TABLE idempotency_keys (
  account_id uuid NOT NULL REFERENCES accounts(id),
  key text NOT NULL,
  request_hash text NOT NULL,
  transfer_id uuid NOT NULL REFERENCES transfers(id),
  response_status int,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (account_id, key),
  CHECK ((response_status IS NULL) = (response_body IS NULL))
);

CREATE INDEX idempotency_expiry ON idempotency_keys (expires_at);
CREATE INDEX idempotency_transfer ON idempotency_keys (transfer_id);

CREATE TABLE daily_usage (
  account_id uuid NOT NULL REFERENCES accounts(id),
  usage_date date NOT NULL,
  total_sent bigint NOT NULL DEFAULT 0 CHECK (total_sent >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, usage_date)
);

CREATE TRIGGER trg_daily_usage_updated_at
  BEFORE UPDATE ON daily_usage
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
