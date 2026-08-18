import pg from "pg";
import { migrateUrl } from "../src/lib/db";

async function main() {
  const db = new pg.Client({ connectionString: migrateUrl() });
  await db.connect();
  try {
    await db.query("DELETE FROM audit_events");
    await db.query("DELETE FROM isolation_claims");
    await db.query("DELETE FROM permits");
    await db.query("DELETE FROM audit_ccloud");
    console.log("demo state cleared (claims, permits, audit)");
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
