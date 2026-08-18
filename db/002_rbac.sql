-- Three service accounts. No account holds two roles.
-- agent-read:   SELECT only (MCP, auditor, handover)
-- agent-propose: grant/refuse transaction (INSERT claims + permits + audit)
-- agent-execute: release after human authority (UPDATE held -> released)

USE interlock;

-- Insecure local clusters reject WITH PASSWORD. User names still carry
-- privileges. Set passwords on a secure / ccloud cluster with ALTER USER.
CREATE USER IF NOT EXISTS "agent-read";
CREATE USER IF NOT EXISTS "agent-propose";
CREATE USER IF NOT EXISTS "agent-execute";

GRANT CONNECT ON DATABASE interlock TO "agent-read";
GRANT CONNECT ON DATABASE interlock TO "agent-propose";
GRANT CONNECT ON DATABASE interlock TO "agent-execute";

GRANT SELECT ON TABLE
  assets, aliases, isolation_claims, permits, precedents, audit_events, crews, audit_ccloud
  TO "agent-read";

GRANT SELECT ON TABLE
  assets, aliases, isolation_claims, permits, precedents, crews
  TO "agent-propose";
GRANT INSERT ON TABLE isolation_claims, permits, audit_events
  TO "agent-propose";

GRANT SELECT ON TABLE isolation_claims, permits, crews, assets, audit_events
  TO "agent-execute";
GRANT UPDATE ON TABLE isolation_claims, permits
  TO "agent-execute";
GRANT INSERT ON TABLE audit_events
  TO "agent-execute";
