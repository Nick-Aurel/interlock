import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { migrateUrl } from "./db";

export type ClusterAuditEvent = {
  timestamp: string;
  user: string;
  statement: string;
  table: string | null;
  eventType: string;
  accessMode: string | null;
  source: string;
};

export type AuditExportResult = {
  parsed: number;
  loaded: number;
  localPath: string;
  s3Key: string | null;
  ccloudRequested: boolean;
};

const STORE = process.env.COCKROACH_STORE || "/tmp/cockroach-interlock";
const SINGLE = "/tmp/interlock-crdb";

function stripCrdbQuotes(value: unknown): string {
  return String(value ?? "")
    .replace(/[‹›]/g, "")
    .trim();
}

function nsToIso(ns: unknown): string {
  const n = typeof ns === "number" ? ns : Number(ns);
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString();
  return new Date(n / 1e6).toISOString();
}

function envelopeUser(line: string): string | null {
  const m = line.match(/user=([A-Za-z0-9._-]+)/);
  return m?.[1] ?? null;
}

export function parseAuditLine(line: string, source: string): ClusterAuditEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const eqBrace = trimmed.indexOf("={");
  const jsonStart =
    eqBrace >= 0 ? eqBrace + 1 : trimmed.startsWith("{") ? 0 : trimmed.indexOf("{");
  if (jsonStart < 0) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed.slice(jsonStart));
  } catch {
    return null;
  }

  const event =
    obj.event && typeof obj.event === "object"
      ? (obj.event as Record<string, unknown>)
      : obj;
  const eventType = String(event.EventType || obj.eventType || "");
  if (eventType && eventType !== "sensitive_table_access") {
    return null;
  }
  if (!eventType && !event.Statement && !obj.statement) {
    return null;
  }

  const user =
    stripCrdbQuotes(event.User || obj.user) || envelopeUser(trimmed) || "unknown";
  const statement = stripCrdbQuotes(event.Statement || obj.statement);
  if (!statement) return null;

  return {
    timestamp: obj.timestamp
      ? String(obj.timestamp)
      : nsToIso(event.Timestamp),
    user,
    statement,
    table: stripCrdbQuotes(event.TableName || obj.table) || null,
    eventType: eventType || "sensitive_table_access",
    accessMode: stripCrdbQuotes(event.AccessMode || obj.accessMode) || null,
    source,
  };
}

export function parseAuditFile(filePath: string): ClusterAuditEvent[] {
  if (!fs.existsSync(filePath)) return [];
  const rows: ClusterAuditEvent[] = [];
  for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
    const parsed = parseAuditLine(line, filePath);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

export function findSqlAuditLogs(): string[] {
  const extra = process.env.SQL_AUDIT_LOG;
  const candidates: string[] = [];
  for (const n of [1, 2, 3]) {
    candidates.push(path.join(STORE, `n${n}`, "logs"));
  }
  candidates.push(path.join(SINGLE, "logs"));
  if (extra) candidates.push(path.dirname(extra));

  const files: string[] = [];
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith("cockroach-sql-audit") && !name.endsWith(".txt")) {
        files.push(path.join(dir, name));
      }
    }
  }
  if (extra && fs.existsSync(extra)) files.push(extra);
  return [...new Set(files)];
}

function requestCcloudExport(): boolean {
  const clusterId = process.env.CLUSTER_ID;
  const bucket = process.env.AUDIT_BUCKET;
  if (!clusterId || !bucket) return false;
  const ccloud = spawnSync(
    "ccloud",
    [
      "log-export",
      "create",
      "--cluster",
      clusterId,
      "--type",
      "audit",
      "--sink-uri",
      `s3://${bucket}/ccloud-audit/?AWS_ACCESS_KEY_ID=${process.env.AWS_ACCESS_KEY_ID || ""}&AWS_SECRET_ACCESS_KEY=${process.env.AWS_SECRET_ACCESS_KEY || ""}`,
    ],
    { encoding: "utf8" },
  );
  if (ccloud.status !== 0) {
    console.warn(
      `ccloud log-export skipped: ${(ccloud.stderr || ccloud.stdout || "").trim()}`,
    );
    return false;
  }
  console.log(`requested ccloud log-export to s3://${bucket}/ccloud-audit/`);
  return true;
}

async function uploadS3(localPath: string, key: string): Promise<string | null> {
  const bucket = process.env.AUDIT_BUCKET;
  if (!bucket || !process.env.AWS_ACCESS_KEY_ID) {
    console.log("AWS credentials or AUDIT_BUCKET unset; leaving export local");
    return null;
  }
  const client = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: fs.readFileSync(localPath),
      ContentType: "application/json",
    }),
  );
  console.log(`uploaded s3://${bucket}/${key}`);
  return key;
}

export async function loadAuditCcloud(events: ClusterAuditEvent[]): Promise<number> {
  const db = new pg.Client({ connectionString: migrateUrl() });
  await db.connect();
  let loaded = 0;
  try {
    for (const event of events) {
      const payload = {
        timestamp: event.timestamp,
        user: event.user,
        statement: event.statement,
        table: event.table,
        eventType: event.eventType,
        accessMode: event.accessMode,
        source: event.source,
      };
      const res = await db.query(
        `INSERT INTO audit_ccloud (payload)
         SELECT $1::jsonb
         WHERE NOT EXISTS (
           SELECT 1 FROM audit_ccloud a
           WHERE a.payload->>'timestamp' = $2
             AND a.payload->>'statement' = $3
             AND a.payload->>'user' = $4
         )`,
        [JSON.stringify(payload), event.timestamp, event.statement, event.user],
      );
      loaded += res.rowCount ?? 0;
    }
  } finally {
    await db.end();
  }
  return loaded;
}

export async function exportAudit(): Promise<AuditExportResult> {
  const outDir = path.join(process.cwd(), "audit-export");
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const localPath = path.join(outDir, `ccloud-audit-${stamp}.json`);

  const ccloudRequested = requestCcloudExport();
  const files = findSqlAuditLogs();
  const events = files.flatMap(parseAuditFile);
  fs.writeFileSync(localPath, JSON.stringify(events, null, 2));
  console.log(`parsed ${events.length} SQL-audit events from ${files.length} log file(s)`);
  console.log(`wrote ${localPath}`);

  const key = `ccloud-audit/${path.basename(localPath)}`;
  let s3Key: string | null = null;
  try {
    s3Key = await uploadS3(localPath, key);
  } catch (err) {
    console.warn(`S3 upload failed: ${(err as Error).message}`);
  }

  const loaded = await loadAuditCcloud(events);
  console.log(`loaded ${loaded} new rows into audit_ccloud`);
  return {
    parsed: events.length,
    loaded,
    localPath,
    s3Key,
    ccloudRequested,
  };
}
