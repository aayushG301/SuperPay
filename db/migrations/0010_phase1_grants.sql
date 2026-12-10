-- Least-privilege grants for superpay_app on Phase 1 tables

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM superpay_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM superpay_app;

-- Migration metadata stays owner-only
REVOKE ALL ON TABLE pgmigrations FROM superpay_app;

-- Core tables
GRANT SELECT, INSERT, UPDATE ON TABLE users TO superpay_app;
GRANT SELECT, INSERT, UPDATE (balance, daily_send_limit, status, blocked_reason, blocked_at, updated_at)
  ON TABLE accounts TO superpay_app;
GRANT SELECT, INSERT, UPDATE (status, failure_reason, updated_at)
  ON TABLE transfers TO superpay_app;
GRANT SELECT, INSERT ON TABLE transfer_events TO superpay_app;
GRANT SELECT, INSERT ON TABLE ledger_entries TO superpay_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE idempotency_keys TO superpay_app;
GRANT SELECT, INSERT, UPDATE ON TABLE daily_usage TO superpay_app;
GRANT SELECT, INSERT ON TABLE audit_log TO superpay_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sessions TO superpay_app;
