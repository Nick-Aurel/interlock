import { parseAuditLine } from "../src/lib/audit-export";
import { grantClaim } from "../src/lib/grant";
import { IDS } from "../db/ids";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv();
process.env.INTERLOCK_LOCAL_EMBED = "1";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const SAMPLE =
  `I210323 18:50:04.518707 1182 8@util/log/event_log.go:32 ⋮ [n1,client=‹[::1]:49851›,hostnossl,user=agent-propose] 2 ={"Timestamp":1616525404415644000,"EventType":"sensitive_table_access","Statement":"‹INSERT INTO isolation_claims (asset_id, permit_id, crew_id, status) VALUES ($1, $2, $3, 'held')›","User":"‹agent-propose›","TableName":"‹interlock.public.isolation_claims›","AccessMode":"rw"}`;

async function main() {
  const parsed = parseAuditLine(SAMPLE, "test");
  assert(parsed, "sample line must parse");
  assert(parsed!.user === "agent-propose", `user=${parsed!.user}`);
  assert(
    parsed!.statement.includes("isolation_claims"),
    "statement must name the mutex table",
  );
  assert(parsed!.eventType === "sensitive_table_access", parsed!.eventType);

  const db = new pg.Client({
    connectionString:
      process.env.MIGRATE_DATABASE_URL ||
      "postgresql://root@localhost:26257/interlock?sslmode=disable",
  });
  await db.connect();
  await db.query("DELETE FROM audit_events");
  await db.query("DELETE FROM isolation_claims");
  await db.query("DELETE FROM permits");
  await db.query("DELETE FROM audit_ccloud");

  const held = await grantClaim({
    crewId: IDS.crewA,
    utterance: "lock out circuit 12 Bravo on the river crossing",
  });
  assert(held.kind === "claim_held", `grant ${held.kind}`);
  assert(held.permitId, "permit id");

  await db.query(
    `INSERT INTO audit_ccloud (payload) VALUES ($1::jsonb)`,
    [
      JSON.stringify({
        timestamp: new Date().toISOString(),
        user: "agent-propose",
        statement: `INSERT INTO isolation_claims ... permit ${held.permitId}`,
        table: "isolation_claims",
        eventType: "sensitive_table_access",
      }),
    ],
  );

  const join = await db.query(
    `SELECT e.action, a.payload->>'user' AS cluster_user
     FROM audit_events e
     LEFT JOIN audit_ccloud a
       ON (a.payload->>'timestamp')::timestamptz
          BETWEEN e.occurred_at - INTERVAL '8 seconds'
          AND e.occurred_at + INTERVAL '8 seconds'
     WHERE e.permit_id = $1`,
    [held.permitId],
  );
  await db.end();

  assert(join.rows.length >= 1, "join must return the grant audit row");
  assert(
    join.rows.some((r) => r.cluster_user === "agent-propose"),
    `cluster user missing: ${JSON.stringify(join.rows)}`,
  );

  console.log("AUDIT TESTS PASS");
}

main().catch((err) => {
  console.error("AUDIT TESTS FAIL");
  console.error(err);
  process.exit(1);
});
