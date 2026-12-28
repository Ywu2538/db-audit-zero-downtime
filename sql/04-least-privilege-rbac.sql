-- Module 5 · Least-Privilege RBAC Role Convergence (idempotent & linter-clean)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw LOGIN PASSWORD 'app_rw_secret' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE app_rw WITH NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auditor_ro') THEN
    CREATE ROLE auditor_ro LOGIN PASSWORD 'auditor_ro_secret' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE auditor_ro WITH NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, app_rw, auditor_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, app_rw, auditor_ro;

GRANT USAGE ON SCHEMA public TO app_rw, auditor_ro;
GRANT SELECT ON customers_safe_v TO app_rw, auditor_ro;

GRANT SELECT, INSERT, UPDATE ON orders TO app_rw;
GRANT SELECT, INSERT ON payment_ledger TO app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;

GRANT SELECT ON orders, payment_ledger TO auditor_ro;
