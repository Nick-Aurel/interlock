import pg from "pg";
import { localEmbed } from "../src/lib/local-embed";
import { embedText } from "../src/lib/embed";
import { toVectorLiteral } from "../src/lib/db";
import { IDS } from "./ids";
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

export { IDS };

const crews = [
  { id: IDS.crewA, name: "Transmission Line Gang" },
  { id: IDS.crewB, name: "Substation Switching" },
  { id: IDS.crewC, name: "Water Treatment" },
];

const assets = [
  {
    id: IDS.line12B,
    code: "line-12B",
    canonical_name: "North Feeder 12",
    description:
      "River-crossing 12 kV circuit feeding the north industrial spur.",
  },
  {
    id: IDS.westBus,
    code: "west-bus",
    canonical_name: "West Substation Bus",
    description: "West bus section at the river substation.",
  },
  {
    id: IDS.mov441,
    code: "mov-441",
    canonical_name: "Pump house isolation valve",
    description: "Motor-operated valve at the treatment plant pump house.",
  },
  {
    id: IDS.elevMr,
    code: "elev-mr",
    canonical_name: "Elevator machine room disconnect",
    description: "Main disconnect for the high-rise machine room.",
  },
  {
    id: IDS.wtg7,
    code: "wtg-7",
    canonical_name: "Wind turbine 7 nacelle lock",
    description: "Rotor lock and nacelle isolation for WTG-7.",
  },
];

const aliases: { assetId: string; alias: string }[] = [
  { assetId: IDS.line12B, alias: "the north feeder" },
  { assetId: IDS.line12B, alias: "circuit 12 Bravo on the river crossing" },
  { assetId: IDS.line12B, alias: "NF-12" },
  { assetId: IDS.westBus, alias: "west substation bus" },
  { assetId: IDS.westBus, alias: "the west bus" },
  { assetId: IDS.mov441, alias: "the valve by the pump house" },
  { assetId: IDS.mov441, alias: "MOV-441" },
  { assetId: IDS.elevMr, alias: "elevator machine room disconnect" },
  { assetId: IDS.wtg7, alias: "wind turbine 7 nacelle lock" },
];

const precedents = [
  {
    assetId: IDS.line12B,
    title: "Near-miss: two beliefs about the north feeder",
    narrative:
      "A switching crew treated the north feeder as de-energized while a line gang was still on circuit 12 Bravo at the river crossing. No shared radio channel. The lock record named NF-12; the field crew said north feeder. Same asset. Different words. The work was stopped after a spotter noticed both tags.",
  },
];

async function embed(text: string): Promise<number[]> {
  if (process.env.INTERLOCK_LOCAL_EMBED === "1") {
    return localEmbed(text);
  }
  return embedText(text);
}

async function main() {
  const url =
    process.env.MIGRATE_DATABASE_URL ||
    "postgresql://root@localhost:26257/interlock?sslmode=disable";
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    for (const crew of crews) {
      await db.query(
        `INSERT INTO crews (id, name) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
        [crew.id, crew.name],
      );
    }
    for (const asset of assets) {
      await db.query(
        `INSERT INTO assets (id, code, canonical_name, description)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET
           code = excluded.code,
           canonical_name = excluded.canonical_name,
           description = excluded.description`,
        [asset.id, asset.code, asset.canonical_name, asset.description],
      );
    }

    await db.query("DELETE FROM aliases");
    for (const row of aliases) {
      const vec = toVectorLiteral(await embed(row.alias));
      await db.query(
        `INSERT INTO aliases (asset_id, alias, embedding)
         VALUES ($1, $2, $3::vector)`,
        [row.assetId, row.alias, vec],
      );
    }

    await db.query("DELETE FROM precedents");
    for (const row of precedents) {
      const vec = toVectorLiteral(await embed(row.narrative));
      await db.query(
        `INSERT INTO precedents (asset_id, title, narrative, embedding)
         VALUES ($1, $2, $3, $4::vector)`,
        [row.assetId, row.title, row.narrative, vec],
      );
    }

    console.log("seed ok");
    console.log(
      "shot 3 pair: 'lock out circuit 12 Bravo on the river crossing' vs 'isolating the north feeder'",
    );
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
