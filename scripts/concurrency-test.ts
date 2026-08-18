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

async function resetClaims() {
  const db = new pg.Client({
    connectionString:
      process.env.MIGRATE_DATABASE_URL ||
      "postgresql://root@localhost:26257/interlock?sslmode=disable",
  });
  await db.connect();
  await db.query("DELETE FROM audit_events");
  await db.query("DELETE FROM isolation_claims");
  await db.query("DELETE FROM permits");
  await db.end();
}

async function counts() {
  const db = new pg.Client({
    connectionString:
      process.env.MIGRATE_DATABASE_URL ||
      "postgresql://root@localhost:26257/interlock?sslmode=disable",
  });
  await db.connect();
  const held = await db.query(
    `SELECT count(*)::int AS n FROM isolation_claims WHERE status = 'held'`,
  );
  const refused = await db.query(
    `SELECT count(*)::int AS n FROM permits WHERE status = 'refused'`,
  );
  const audits = await db.query(`SELECT count(*)::int AS n FROM audit_events`);
  await db.end();
  return {
    held: held.rows[0].n as number,
    refused: refused.rows[0].n as number,
    audits: audits.rows[0].n as number,
  };
}

async function main() {
  await resetClaims();
  const [a, b] = await Promise.all([
    grantClaim({
      crewId: IDS.crewA,
      utterance: "lock out circuit 12 Bravo on the river crossing",
    }),
    grantClaim({
      crewId: IDS.crewB,
      utterance: "isolating the north feeder",
    }),
  ]);

  console.log("A", a.kind, a.reason);
  console.log("B", b.kind, b.reason);

  const kinds = [a.kind, b.kind].sort().join(",");
  if (kinds !== "claim_held,refused") {
    throw new Error(`expected one held and one refused, got ${kinds}`);
  }

  const heldDecision = a.kind === "claim_held" ? a : b;
  const refusedDecision = a.kind === "refused" ? a : b;
  if (!refusedDecision.holdingCrewName) {
    throw new Error("refusal did not name the holding crew");
  }
  if (!refusedDecision.collidingUtterance) {
    throw new Error("refusal did not quote the colliding permit text");
  }
  if (heldDecision.implicatedAssets[0]?.code !== "line-12B") {
    throw new Error("shot 3 pair did not resolve to line-12B");
  }

  const c = await counts();
  if (c.held !== 1) throw new Error(`held claims=${c.held}, want 1`);
  if (c.refused !== 1) throw new Error(`refused permits=${c.refused}, want 1`);
  if (c.audits < 2) throw new Error(`audit_events=${c.audits}, want >= 2`);

  console.log("CONCURRENCY PASS");
  console.log(JSON.stringify(c));
}

main().catch((err) => {
  console.error("CONCURRENCY FAIL");
  console.error(err);
  process.exit(1);
});
