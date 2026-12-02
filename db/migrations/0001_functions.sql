-- Shared trigger helper functions (must be created before any table triggers reference them)

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION forbid_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% on % is forbidden (append-only)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

