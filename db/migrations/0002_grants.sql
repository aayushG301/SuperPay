-- Schema-level privilege baseline for superpay_app
-- Table and column grants are added alongside table creation migrations.

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO superpay_app;
GRANT EXECUTE ON FUNCTION set_updated_at() TO superpay_app;
GRANT EXECUTE ON FUNCTION forbid_mutation() TO superpay_app;

