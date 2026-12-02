-- Run once during Postgres initialization (and by test harnesses).
-- Creates the two database roles:
--   superpay_owner: owns schema and tables, runs migrations only (never in runtime env)
--   superpay_app:   least-privilege runtime role for API and worker processes

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'superpay_owner') THEN
    CREATE ROLE superpay_owner LOGIN PASSWORD 'superpay_owner_pass'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'superpay_app') THEN
    CREATE ROLE superpay_app LOGIN PASSWORD 'superpay_app_pass'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

ALTER DATABASE superpay OWNER TO superpay_owner;
ALTER SCHEMA public OWNER TO superpay_owner;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO superpay_owner;
GRANT USAGE ON SCHEMA public TO superpay_app;

-- Guardrails for runtime sessions
ALTER ROLE superpay_app SET statement_timeout = '10s';
ALTER ROLE superpay_app SET lock_timeout = '5s';
ALTER ROLE superpay_app SET idle_in_transaction_session_timeout = '15s';

