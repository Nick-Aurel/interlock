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

const { Pool } = pg;

const pools: Record<string, pg.Pool> = {};

function pool(name: string, connectionString: string): pg.Pool {
  if (!pools[name]) {
    pools[name] = new Pool({
      connectionString,
      max: 8,
      connectionTimeoutMillis: 4000,
    });
  }
  return pools[name];
}

export function migrateUrl(): string {
  return (
    process.env.MIGRATE_DATABASE_URL ||
    "postgresql://root@localhost:26257/interlock?sslmode=disable"
  );
}

export function proposePool(): pg.Pool {
  return pool(
    "propose",
    process.env.DATABASE_URL ||
      "postgresql://agent-propose:interlock-propose-dev@localhost:26257/interlock?sslmode=disable",
  );
}

export function executePool(): pg.Pool {
  return pool(
    "execute",
    process.env.EXECUTE_DATABASE_URL ||
      "postgresql://agent-execute:interlock-execute-dev@localhost:26257/interlock?sslmode=disable",
  );
}

export function readPool(): pg.Pool {
  return pool(
    "read",
    process.env.MCP_DATABASE_URL ||
      "postgresql://agent-read:interlock-read-dev@localhost:26257/interlock?sslmode=disable",
  );
}

export function rootPool(): pg.Pool {
  return pool("root", migrateUrl());
}

export function toVectorLiteral(values: number[]): string {
  if (values.length !== 1024) {
    throw new Error(`expected 1024-d embedding, got ${values.length}`);
  }
  return `[${values.map((n) => (Number.isFinite(n) ? n.toFixed(8) : "0")).join(",")}]`;
}

export function isRetryError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "40001" || (e?.message || "").includes("restart transaction");
}

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string };
  return e?.code === "23505";
}

export async function withSerializable<T>(
  db: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
  retries = 5,
): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      last = err;
      if (!isRetryError(err) || attempt === retries - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
    } finally {
      client.release();
    }
  }
  throw last;
}
