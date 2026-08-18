-- Cluster-level statement audit on the mutex and the ledger.
-- Application audit_events is written in the same transaction as the state change.
-- This flag emits SQL audit log lines that ccloud (or local log files) export to S3.

USE interlock;

ALTER TABLE isolation_claims SET (schema_locked = false);
ALTER TABLE permits SET (schema_locked = false);
ALTER TABLE audit_events SET (schema_locked = false);

ALTER TABLE isolation_claims EXPERIMENTAL_AUDIT SET READ WRITE;
ALTER TABLE permits EXPERIMENTAL_AUDIT SET READ WRITE;
ALTER TABLE audit_events EXPERIMENTAL_AUDIT SET READ WRITE;
