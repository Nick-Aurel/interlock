-- Three service accounts. No account holds two roles.
-- agent-read:   SELECT only (MCP, auditor, handover)
-- agent-propose: grant/refuse transaction (INSERT claims + permits + audit)
-- agent-execute: release after human authority (UPDATE held -> released)

USE interlock;

CREATE USER IF NOT EXISTS "agent-read" WITH PASSWORD 'interlock-read-dev';
CREATE USER IF NOT EXISTS "agent-propose" WITH PASSWORD 'interlock-propose-dev';
CREATE USER IF NOT EXISTS "agent-execute" WITH PASSWORD 'interlock-execute-dev';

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
