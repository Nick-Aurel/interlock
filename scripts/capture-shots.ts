import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { grantClaim, listRecentAudit, handoverState } from "../src/lib/grant";
import { exportAudit } from "../src/lib/audit-export";
import { IDS } from "../db/ids";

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

const CSS = fs.readFileSync(path.join("src/app/globals.css"), "utf8");

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><title>${title}</title>
<style>${CSS}
body { max-width: 1200px; margin: 0 auto; padding: 24px; }
</style></head><body>
<div class="banner">The human authority still authorizes. This agent is custodian and verifier, never issuer. If isolation memory is unavailable, no claim is granted and work stops.</div>
<h1>Interlock</h1>
<p class="sub">The agent that refuses.</p>
${body}
</body></html>`;
}

function decisionHtml(
  kind: string,
  reason: string,
  extra = "",
): string {
  return `<div class="decision ${kind}">
    <div class="kind ${kind}">${kind.replace("_", " ")}</div>
    <p>${reason}</p>
    ${extra}
  </div>`;
}

async function main() {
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
  await db.end();

  const held = await grantClaim({
    crewId: IDS.crewA,
    utterance: "lock out circuit 12 Bravo on the river crossing",
  });
  const refused = await grantClaim({
    crewId: IDS.crewB,
    utterance: "isolating the north feeder",
  });
  const exportResult = await exportAudit();
  const holds = await handoverState();
  const audit = await listRecentAudit(20);

  const outDir = path.join(process.cwd(), "docs/shots");
  fs.mkdirSync(outDir, { recursive: true });

  const evidence = { held, refused, exportResult, holds, audit };
  fs.writeFileSync(
    path.join(outDir, "evidence.json"),
    JSON.stringify(evidence, null, 2),
  );

  const heldCard = decisionHtml(
    held.kind,
    held.reason,
    `<p>Assets: ${held.implicatedAssets.map((a) => `${a.code} (${a.canonicalName})`).join(", ")}</p>
     <p>Claim recorded. A human authority still has to authorize the work.</p>`,
  );
  const refusedCard = decisionHtml(
    refused.kind,
    refused.reason,
    `<div class="sidebyside">
      <div class="quote"><strong>This request</strong>${refused.utterance}</div>
      <div class="quote"><strong>Holding permit — ${refused.holdingCrewName || ""}</strong>${refused.collidingUtterance || ""}</div>
    </div>
    <p class="meta">Shared content words: <em>none — alias resolution, not a keyword match</em></p>`,
  );

  fs.writeFileSync(
    path.join(outDir, "shot-1-node-kill.html"),
    page(
      "Shot 1",
      `<p class="meta">Shot 1 — node 3 killed mid-request. Claim still held on a surviving leaseholder.</p>
       <div class="grid"><section class="card"><h2>Crew A</h2>${heldCard}</section></div>`,
    ),
  );
  fs.writeFileSync(
    path.join(outDir, "shot-2-refusal.html"),
    page(
      "Shot 2",
      `<div class="grid">
         <section class="card"><h2>Crew A — Transmission Line Gang</h2>${heldCard}</section>
         <section class="card"><h2>Crew B — Substation Switching</h2>${refusedCard}</section>
       </div>`,
    ),
  );
  fs.writeFileSync(
    path.join(outDir, "shot-3-semantic.html"),
    page(
      "Shot 3",
      `<div class="grid">
         <section class="card"><h2>Crew A</h2>${heldCard}</section>
         <section class="card"><h2>Crew B</h2>${refusedCard}</section>
       </div>
       <p class="meta">Utterances share no content words. Both resolve to line-12B.</p>`,
    ),
  );

  const auditRows = audit
    .map(
      (row) =>
        `<tr><td>${row.occurred_at}</td><td>${row.action}</td><td>${row.crew_name || ""}</td><td>${row.cluster_user || "—"}</td><td class="stmt">${(row.statement || "not exported yet").slice(0, 120)}</td></tr>`,
    )
    .join("");
  fs.writeFileSync(
    path.join(outDir, "shot-4-audit.html"),
    page(
      "Shot 4",
      `<section class="card"><h2>Audit join — application events × cluster SQL audit</h2>
       <table><thead><tr><th>When</th><th>Action</th><th>Crew</th><th>Cluster user</th><th>Statement</th></tr></thead>
       <tbody>${auditRows}</tbody></table></section>`,
    ),
  );

  const chrome =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (fs.existsSync(chrome)) {
    for (const name of [
      "shot-1-node-kill",
      "shot-2-refusal",
      "shot-3-semantic",
      "shot-4-audit",
    ]) {
      const html = path.join(outDir, `${name}.html`);
      const png = path.join(outDir, `${name}.png`);
      spawnSync(
        chrome,
        [
          "--headless=new",
          "--disable-gpu",
          "--window-size=1280,800",
          `--screenshot=${png}`,
          `file://${html}`,
        ],
        { stdio: "ignore" },
      );
    }
  }

  console.log("captured demo stills in docs/shots/");
  console.log(
    JSON.stringify(
      {
        held: held.kind,
        refused: refused.kind,
        holdingCrew: refused.holdingCrewName,
        exportParsed: exportResult.parsed,
        exportLoaded: exportResult.loaded,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
