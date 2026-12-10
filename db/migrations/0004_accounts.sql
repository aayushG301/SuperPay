-- Accounts table: balances, limits, and operational status

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  type text NOT NULL CHECK (type IN ('USER', 'MERCHANT', 'SYSTEM')),
  balance bigint NOT NULL DEFAULT 0,
  daily_send_limit bigint CHECK (daily_send_limit IS NULL OR daily_send_limit > 0),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED')),
  blocked_reason text,
  blocked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT balance_non_negative CHECK (type = 'SYSTEM' OR balance >= 0),
  CONSTRAINT system_has_no_owner  CHECK ((type = 'SYSTEM') = (user_id IS NULL)),
  CONSTRAINT system_unlimited     CHECK (type <> 'SYSTEM' OR daily_send_limit IS NULL),
  CONSTRAINT blocked_consistent   CHECK ((status = 'BLOCKED') = (blocked_at IS NOT NULL))
);

CREATE UNIQUE INDEX one_system_account ON accounts (type) WHERE type = 'SYSTEM';
CREATE UNIQUE INDEX one_account_per_user ON accounts (user_id) WHERE user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION check_account_owner_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  owner_role text;
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    SELECT role INTO owner_role FROM users WHERE id = NEW.user_id;
    IF owner_role IS NULL THEN
      RAISE EXCEPTION 'Referenced user % does not exist', NEW.user_id;
    END IF;
    IF owner_role = 'ADMIN' THEN
      RAISE EXCEPTION 'ADMIN users may not own an account';
    END IF;
    IF owner_role <> NEW.type THEN
      RAISE EXCEPTION 'Account type % does not match user role %', NEW.type, owner_role;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION forbid_account_identity_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.type IS DISTINCT FROM OLD.type OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Changing account type or user_id is forbidden';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_accounts_owner_role
  BEFORE INSERT ON accounts
  FOR EACH ROW EXECUTE FUNCTION check_account_owner_role();

CREATE TRIGGER trg_accounts_forbid_identity_change
  BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION forbid_account_identity_change();

CREATE TRIGGER trg_accounts_updated_at
  BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_accounts_forbid_delete
  BEFORE DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
