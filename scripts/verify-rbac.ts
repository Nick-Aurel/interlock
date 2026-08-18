import fs from "node:fs";
import path from "node:path";
import pg from "pg";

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

type Check = { name: string; ok: boolean; detail: string };

async function expectFail(
  url: string,
  sql: string,
  name: string,
): Promise<Check> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql);
    await c.end();
    return { name, ok: false, detail: "expected permission error, query succeeded" };
  } catch (err) {
    await c.end();
    const msg = (err as Error).message || "";
    const denied = /permission|privilege|denied|42501/i.test(msg);
    return {
      name,
      ok: denied,
      detail: denied ? `blocked: ${msg.split("\n")[0]}` : msg,
    };
  }
}

async function expectOk(
  url: string,
  sql: string,
  name: string,
): Promise<Check> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql);
    await c.end();
    return { name, ok: true, detail: "allowed" };
  } catch (err) {
    await c.end();
    return { name, ok: false, detail: (err as Error).message };
  }
}

async function main() {
  const read =
    process.env.MCP_DATABASE_URL ||
    "postgresql://agent-read:interlock-read-dev@localhost:26257/interlock?sslmode=disable";
  const propose =
    process.env.DATABASE_URL ||
    "postgresql://agent-propose:interlock-propose-dev@localhost:26257/interlock?sslmode=disable";
  const execute =
    process.env.EXECUTE_DATABASE_URL ||
    "postgresql://agent-execute:interlock-execute-dev@localhost:26257/interlock?sslmode=disable";

  const checks = [
    await expectOk(read, "SELECT count(*) FROM permits", "agent-read SELECT permits"),
    await expectOk(read, "SELECT count(*) FROM isolation_claims", "agent-read SELECT claims"),
    await expectFail(
      read,
      "INSERT INTO audit_events (action) VALUES ('nope')",
      "agent-read cannot INSERT",
    ),
    await expectFail(
      read,
      "UPDATE permits SET status = 'released'",
      "agent-read cannot UPDATE",
    ),
    await expectFail(read, "DELETE FROM permits", "agent-read cannot DELETE"),
    await expectOk(
      propose,
      "SELECT count(*) FROM aliases",
      "agent-propose SELECT aliases",
    ),
    await expectFail(
      propose,
      "UPDATE isolation_claims SET status = 'released'",
      "agent-propose cannot UPDATE claims",
    ),
    await expectFail(
      propose,
      "UPDATE permits SET status = 'released'",
      "agent-propose cannot UPDATE permits",
    ),
    await expectFail(
      propose,
      "INSERT INTO assets (code, canonical_name, description) VALUES ('x', 'x', 'x')",
      "agent-propose cannot INSERT assets",
    ),
    await expectFail(
      propose,
      "DELETE FROM isolation_claims",
      "agent-propose cannot DELETE claims",
    ),
    await expectFail(
      execute,
      "INSERT INTO isolation_claims (asset_id, permit_id, crew_id, status) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'held')",
      "agent-execute cannot INSERT claims",
    ),
    await expectFail(
      execute,
      "INSERT INTO permits (crew_id, utterance, status) VALUES (gen_random_uuid(), 'nope', 'claim_held')",
      "agent-execute cannot INSERT permits",
    ),
    await expectOk(
      execute,
      "SELECT count(*) FROM isolation_claims",
      "agent-execute SELECT claims",
    ),
    await expectFail(
      execute,
      "SELECT count(*) FROM aliases",
      "agent-execute cannot SELECT aliases",
    ),
  ];

  for (const c of checks) {
    console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name} — ${c.detail}`);
  }
  if (checks.some((c) => !c.ok)) process.exit(1);
  console.log("RBAC verification passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
