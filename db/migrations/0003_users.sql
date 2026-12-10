-- Users table: authentication identity, PIN hashes, lockout tracking, and role

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  role text NOT NULL CHECK (role IN ('USER', 'MERCHANT', 'ADMIN')),
  pin_hash text NOT NULL,
  transaction_pin_hash text NOT NULL,
  failed_pin_attempts int NOT NULL DEFAULT 0 CHECK (failed_pin_attempts >= 0),
  locked_until timestamptz,
  biometric_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_requires_biometric CHECK (role <> 'ADMIN' OR biometric_required)
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_users_forbid_delete
  BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
