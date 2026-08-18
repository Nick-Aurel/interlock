import { grantClaim, releaseClaim } from "../src/lib/grant";
import { IDS } from "../db/ids";
import { localEmbed } from "../src/lib/local-embed";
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

async function reset() {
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

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

async function main() {
  await reset();

  const held = await grantClaim({
    crewId: IDS.crewA,
    utterance: "lock out circuit 12 Bravo on the river crossing",
  });
  assert(held.kind === "claim_held", `expected claim_held, got ${held.kind}`);
  assert(held.humanMustAuthorize, "humanMustAuthorize must be true");
  assert(
    held.implicatedAssets.some((a) => a.code === "line-12B"),
    "must resolve to line-12B",
  );
  assert(held.precedents.length >= 1, "must recall the near-miss precedent");

  const refused = await grantClaim({
    crewId: IDS.crewB,
    utterance: "isolating the north feeder",
  });
  assert(refused.kind === "refused", `expected refused, got ${refused.kind}`);
  assert(
    (refused.holdingCrewName || "").includes("Transmission"),
    `must name holding crew, got ${refused.holdingCrewName}`,
  );
  assert(
    (refused.collidingUtterance || "").toLowerCase().includes("circuit 12 bravo"),
    "must quote colliding utterance with no shared keywords vs north feeder",
  );

  const escalated = await grantClaim({
    crewId: IDS.crewC,
    utterance: "please isolate the purple unicorn transformer",
    embedding: localEmbed("please isolate the purple unicorn transformer"),
  });
  assert(
    escalated.kind === "escalated",
    `unknown alias must escalate, got ${escalated.kind}`,
  );

  const rel = await releaseClaim(held.permitId!);
  assert(rel.ok, rel.reason);

  const again = await grantClaim({
    crewId: IDS.crewB,
    utterance: "isolating the north feeder",
  });
  assert(
    again.kind === "claim_held",
    `after release, crew B should hold, got ${again.kind}`,
  );

  console.log("GRANT TESTS PASS");
}

main().catch((err) => {
  console.error("GRANT TESTS FAIL");
  console.error(err);
  process.exit(1);
});
