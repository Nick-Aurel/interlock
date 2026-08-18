import { grantClaim } from "../src/lib/grant";
import { parsedFromModel, parseUtterance } from "../src/lib/embed";
import { IDS } from "../db/ids";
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

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

async function main() {
  const dumped = parsedFromModel({
    intent: "isolate",
    notes: "looks like a feeder",
    assetId: "a1000000-0000-4000-8000-000000000001",
    asset_ids: ["line-12B"],
    assets: [{ id: "line-12B" }],
  });
  assert(dumped.intent === "isolate", "intent kept");
  assert(
    !("assetId" in dumped) && !("asset_ids" in dumped) && !("assets" in dumped),
    "asset fields from the model must be discarded",
  );
  assert(!JSON.stringify(dumped).includes("line-12B"), "asset code must not leak");
  assert(
    !JSON.stringify(dumped).includes("a1000000"),
    "asset UUID must not leak",
  );

  process.env.INTERLOCK_LOCAL_EMBED = "1";
  const local = await parseUtterance(
    "isolate line-12B asset a1000000-0000-4000-8000-000000000001",
  );
  assert(local.intent === "isolate", "local parser still only returns intent");
  assert(local.notes === "local parser", "local parser does not echo asset IDs");

  delete process.env.INTERLOCK_LOCAL_EMBED;
  process.env.BEDROCK_ENDPOINT = "http://127.0.0.1:9";
  process.env.AWS_ACCESS_KEY_ID = "AKIATEST";
  process.env.AWS_SECRET_ACCESS_KEY = "secret";
  process.env.AWS_REGION = "us-east-1";

  const down = await grantClaim({
    crewId: IDS.crewA,
    utterance: "lock out circuit 12 Bravo on the river crossing",
  });
  assert(
    down.kind === "memory_unavailable",
    `Bedrock down must fail closed, got ${down.kind}`,
  );
  assert(down.permitId === null, "fail closed must not issue a permit");
  assert(/work stops/i.test(down.reason), down.reason);

  console.log("BEDROCK TESTS PASS");
}

main().catch((err) => {
  console.error("BEDROCK TESTS FAIL");
  console.error(err);
  process.exit(1);
});
