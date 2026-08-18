import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { toVectorLiteral } from "../src/lib/db";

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

function unit(i: number): number[] {
  const v = new Array<number>(1024).fill(0);
  v[i] = 1;
  return v;
}

async function main() {
  const url =
    process.env.MIGRATE_DATABASE_URL ||
    "postgresql://root@localhost:26257/defaultdb?sslmode=disable";
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(`SET CLUSTER SETTING feature.vector_index.enabled = true`);
    await db.query(`CREATE DATABASE IF NOT EXISTS interlock_feasibility`);
    await db.query(`USE interlock_feasibility`);
    await db.query(`DROP TABLE IF EXISTS isolation_claims`);
    await db.query(`DROP TABLE IF EXISTS aliases`);
    await db.query(`
      CREATE TABLE aliases (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id UUID NOT NULL,
        alias STRING NOT NULL,
        embedding VECTOR(1024) NOT NULL
      )`);
    await db.query(`
      CREATE TABLE isolation_claims (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id UUID NOT NULL,
        status STRING NOT NULL
      )`);
    await db.query(
      `CREATE UNIQUE INDEX ON isolation_claims (asset_id) WHERE status = 'held'`,
    );
    await db.query(`CREATE VECTOR INDEX ON aliases (embedding vector_cosine_ops)`);

    const v = toVectorLiteral(unit(0));
    await db.query(
      `INSERT INTO aliases (asset_id, alias, embedding) VALUES ($1, $2, $3::vector)`,
      ["a1000000-0000-4000-8000-000000000001", "north feeder", v],
    );

    await db.query("BEGIN");
    await db.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
    const search = await db.query<{ asset_id: string; distance: number }>(
      `SELECT asset_id, embedding <=> $1::vector AS distance
       FROM aliases
       ORDER BY embedding <=> $1::vector
       LIMIT 8`,
      [v],
    );
    if (search.rows.length !== 1) {
      throw new Error(`expected 1 alias hit, got ${search.rows.length}`);
    }
    await db.query(
      `INSERT INTO isolation_claims (asset_id, status) VALUES ($1, 'held')`,
      [search.rows[0].asset_id],
    );
    await db.query("COMMIT");

    const held = await db.query(`SELECT count(*)::int AS n FROM isolation_claims WHERE status = 'held'`);
    if (Number(held.rows[0].n) !== 1) {
      throw new Error(`claim did not commit (n=${held.rows[0].n})`);
    }
    console.log("FEASIBILITY PASS");
    console.log("vector search ran inside SERIALIZABLE");
    console.log("exact-key claim insert committed in the same transaction");
    console.log(`resolved asset_id=${search.rows[0].asset_id} distance=${search.rows[0].distance}`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error("FEASIBILITY FAIL");
  console.error(err);
  process.exit(1);
});
