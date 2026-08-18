import { createHash } from "node:crypto";

export const EMBEDDING_DIM = 1024;

function seededUnit(seed: string, dim = EMBEDDING_DIM): number[] {
  const out = new Array<number>(dim).fill(0);
  let norm = 0;
  for (let i = 0; i < dim; i++) {
    const h = createHash("sha256")
      .update(`${seed}:${i}`)
      .digest();
    const n = (h.readInt32BE(0) / 0x7fffffff) * 2 - 1;
    out[i] = n;
    norm += n * n;
  }
  norm = Math.sqrt(norm) || 1;
  return out.map((x) => x / norm);
}

function addNoise(base: number[], salt: string, scale = 0.02): number[] {
  const noise = seededUnit(salt);
  const mixed = base.map((v, i) => v + noise[i] * scale);
  const norm = Math.sqrt(mixed.reduce((s, x) => s + x * x, 0)) || 1;
  return mixed.map((x) => x / norm);
}

/**
 * Local embedding space used only when INTERLOCK_LOCAL_EMBED=1.
 * Same-asset aliases share a cluster vector so shot 3 works without Bedrock.
 * Unknown text hashes independently and will not match — empty resolution
 * then fails closed.
 */
export const DEMO_CLUSTERS: Record<string, string[]> = {
  "line-12B": [
    "the north feeder",
    "north feeder",
    "nf-12",
    "circuit 12 bravo on the river crossing",
    "circuit 12 bravo",
    "lock out circuit 12 bravo on the river crossing",
    "isolating the north feeder",
    "locking nf-12",
    "north feeder 12",
    "river-crossing circuit",
  ],
  "west-bus": [
    "west substation bus",
    "the west bus",
    "bus-w1",
    "isolating the west bus",
  ],
  "mov-441": [
    "the valve by the pump house",
    "pump house isolation valve",
    "mov-441",
    "lock out mov-441",
  ],
  "elev-mr": [
    "elevator machine room disconnect",
    "the machine room breaker",
    "elev-mr",
  ],
  "wtg-7": [
    "wind turbine 7 nacelle lock",
    "turbine seven rotor lock",
    "wtg-7",
  ],
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function clusterFor(text: string): string | null {
  const n = normalize(text);
  for (const [code, phrases] of Object.entries(DEMO_CLUSTERS)) {
    for (const phrase of phrases) {
      if (n === phrase || n.includes(phrase) || phrase.includes(n)) {
        return code;
      }
    }
  }
  return null;
}

export function localEmbed(text: string): number[] {
  const cluster = clusterFor(text);
  if (!cluster) {
    return seededUnit(`unknown:${normalize(text)}`);
  }
  const base = seededUnit(`cluster:${cluster}`);
  return addNoise(base, `alias:${normalize(text)}`);
}
