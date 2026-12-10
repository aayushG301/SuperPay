-- Append-only transfer status history

CREATE TABLE transfer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  transfer_id uuid NOT NULL REFERENCES transfers(id),
  from_status text,
  to_status text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX transfer_events_transfer ON transfer_events (transfer_id, seq);

CREATE TRIGGER trg_transfer_events_forbid_row
  BEFORE UPDATE OR DELETE ON transfer_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER trg_transfer_events_forbid_truncate
  BEFORE TRUNCATE ON transfer_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
