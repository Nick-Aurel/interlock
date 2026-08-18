import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const files = [
  "001_schema.sql",
  "004_vector_indexes.sql",
  "002_rbac.sql",
  "003_audit.sql",
];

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

function withDb(url: string, dbname: string) {
  return url.replace(/\/[^/?]+(\?.*)?$/, `/${dbname}$1`);
}

function splitStatements(sql: string): string[] {
  const withoutComments = sql
    .split("\n")
    .map((line) => {
      const idx = line.indexOf("--");
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join("\n");
  return withoutComments
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main() {
  const configured =
    process.env.MIGRATE_DATABASE_URL ||
    "postgresql://root@localhost:26257/defaultdb?sslmode=disable";
  const adminUrl = withDb(configured, "defaultdb");
  const dbUrl = withDb(configured, "interlock");

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query("CREATE DATABASE IF NOT EXISTS interlock");
  } finally {
    await admin.end();
  }

  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.join("db", file), "utf8");
      console.log(`applying ${file}`);
      for (const stmt of splitStatements(sql)) {
        await db.query(stmt);
      }
    }
    console.log("migrate ok");
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
