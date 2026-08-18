import type pg from "pg";
import {
  isRetryError,
  isUniqueViolation,
  proposePool,
  executePool,
  readPool,
  toVectorLiteral,
  withSerializable,
} from "./db";
import {
  embedText,
  parseUtterance,
  MemoryUnavailableError,
  type ParsedRequest,
} from "./embed";

class ClaimCollisionError extends Error {
  constructor() {
    super("held-claim collision");
    this.name = "ClaimCollisionError";
  }
}

export const COSINE_DISTANCE_CUTOFF = 0.35;
export const ALIAS_LIMIT = 16;
export const PRECEDENT_LIMIT = 5;

export type DecisionKind =
  | "claim_held"
  | "refused"
  | "escalated"
  | "memory_unavailable";

export type PrecedentHit = {
  id: string;
  title: string;
  narrative: string;
  distance: number;
};

export type AliasHit = {
  assetId: string;
  assetCode: string;
  alias: string;
  distance: number;
};

export type GrantDecision = {
  kind: DecisionKind;
  permitId: string | null;
  crewId: string;
  utterance: string;
  reason: string;
  implicatedAssetIds: string[];
  implicatedAssets: { id: string; code: string; canonicalName: string }[];
  holdingCrewName?: string;
  collidingPermitId?: string;
  collidingUtterance?: string;
  aliases: AliasHit[];
  precedents: PrecedentHit[];
  humanMustAuthorize: true;
};

export type GrantInput = {
  crewId: string;
  utterance: string;
  embedding?: number[];
};

type ResolvedAsset = {
  assetId: string;
  code: string;
  canonicalName: string;
};

async function resolveScope(
  client: pg.PoolClient,
  vector: string,
): Promise<{ assets: ResolvedAsset[]; aliases: AliasHit[] }> {
  const aliasRes = await client.query<{
    asset_id: string;
    code: string;
    canonical_name: string;
    alias: string;
    distance: number;
  }>(
    `SELECT
        a.id AS asset_id,
        a.code,
        a.canonical_name,
        al.alias,
        al.embedding <=> $1::vector AS distance
      FROM aliases al
      JOIN assets a ON a.id = al.asset_id
      ORDER BY al.embedding <=> $1::vector
      LIMIT $2`,
    [vector, ALIAS_LIMIT],
  );

  const aliases: AliasHit[] = aliasRes.rows.map((row) => ({
    assetId: row.asset_id,
    assetCode: row.code,
    alias: row.alias,
    distance: Number(row.distance),
  }));

  const byAsset = new Map<string, ResolvedAsset>();
  for (const row of aliasRes.rows) {
    if (Number(row.distance) < COSINE_DISTANCE_CUTOFF) {
      byAsset.set(row.asset_id, {
        assetId: row.asset_id,
        code: row.code,
        canonicalName: row.canonical_name,
      });
    }
  }

  // Recall-oriented extra pass: active held permit utterances, then map
  // those permits' claimed assets. Never decides the conflict.
  const extra = await client.query<{ asset_id: string; code: string; canonical_name: string }>(
    `SELECT DISTINCT a.id AS asset_id, a.code, a.canonical_name
     FROM permits p
     JOIN isolation_claims c ON c.permit_id = p.id AND c.status = 'held'
     JOIN assets a ON a.id = c.asset_id
     WHERE p.status = 'claim_held'
       AND p.utterance_embedding IS NOT NULL
       AND (p.utterance_embedding <=> $1::vector) < $2`,
    [vector, COSINE_DISTANCE_CUTOFF],
  );
  for (const row of extra.rows) {
    byAsset.set(row.asset_id, {
      assetId: row.asset_id,
      code: row.code,
      canonicalName: row.canonical_name,
    });
  }

  return { assets: [...byAsset.values()], aliases };
}

async function recallPrecedents(
  client: pg.PoolClient,
  vector: string,
  assetIds: string[],
): Promise<PrecedentHit[]> {
  if (assetIds.length === 0) return [];
  const res = await client.query<{
    id: string;
    title: string;
    narrative: string;
    distance: number;
  }>(
    `SELECT id, title, narrative, embedding <=> $1::vector AS distance
     FROM precedents
     WHERE asset_id = ANY($2::uuid[])
     ORDER BY embedding <=> $1::vector
     LIMIT $3`,
    [vector, assetIds, PRECEDENT_LIMIT],
  );
  return res.rows.map((row) => ({
    id: row.id,
    title: row.title,
    narrative: row.narrative,
    distance: Number(row.distance),
  }));
}

async function lookupHolder(
  db: pg.Pool,
  assetIds: string[],
): Promise<{
  crewName: string;
  permitId: string;
  utterance: string;
} | null> {
  const res = await db.query<{
    crew_name: string;
    permit_id: string;
    utterance: string;
  }>(
    `SELECT cr.name AS crew_name, p.id AS permit_id, p.utterance
     FROM isolation_claims c
     JOIN permits p ON p.id = c.permit_id
     JOIN crews cr ON cr.id = c.crew_id
     WHERE c.status = 'held' AND c.asset_id = ANY($1::uuid[])
     LIMIT 1`,
    [assetIds],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    crewName: row.crew_name,
    permitId: row.permit_id,
    utterance: row.utterance,
  };
}

async function writeRefusal(args: {
  crewId: string;
  utterance: string;
  vector: string;
  reason: string;
  action: "refuse" | "escalate";
  implicated: ResolvedAsset[];
  aliases: AliasHit[];
  collidingPermitId?: string;
}): Promise<string> {
  const permitId = crypto.randomUUID();
  await withSerializable(proposePool(), async (client) => {
    await client.query(
      `INSERT INTO permits (
          id, crew_id, utterance, utterance_embedding, status, reason, colliding_permit_id
        ) VALUES ($1, $2, $3, $4::vector, $5, $6, $7)`,
      [
        permitId,
        args.crewId,
        args.utterance,
        args.vector,
        args.action === "escalate" ? "escalated" : "refused",
        args.reason,
        args.collidingPermitId ?? null,
      ],
    );
    await client.query(
      `INSERT INTO audit_events (permit_id, crew_id, action, detail)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        permitId,
        args.crewId,
        args.action,
        JSON.stringify({
          reason: args.reason,
          implicated: args.implicated.map((a) => a.code),
          aliases: args.aliases.slice(0, 8),
          collidingPermitId: args.collidingPermitId ?? null,
        }),
      ],
    );
  });
  return permitId;
}

function closed(input: GrantInput, utterance: string, message: string): GrantDecision {
  return {
    kind: "memory_unavailable",
    permitId: null,
    crewId: input.crewId,
    utterance,
    reason: `${message}. No permit issued. Work stops.`,
    implicatedAssetIds: [],
    implicatedAssets: [],
    aliases: [],
    precedents: [],
    humanMustAuthorize: true,
  };
}

function decisionFromAssets(
  assets: ResolvedAsset[],
  aliases: AliasHit[],
  extra: Pick<GrantDecision, "kind" | "permitId" | "crewId" | "utterance" | "reason"> &
    Partial<GrantDecision>,
): GrantDecision {
  return {
    implicatedAssetIds: assets.map((a) => a.assetId),
    implicatedAssets: assets.map((a) => ({
      id: a.assetId,
      code: a.code,
      canonicalName: a.canonicalName,
    })),
    aliases,
    precedents: extra.precedents ?? [],
    humanMustAuthorize: true,
    ...extra,
  };
}

async function claimAssets(
  client: pg.PoolClient,
  assetIds: string[],
  permitId: string,
  crewId: string,
): Promise<void> {
  let claimed = 0;
  for (const assetId of assetIds) {
    try {
      const ins = await client.query<{ asset_id: string }>(
        `INSERT INTO isolation_claims (asset_id, permit_id, crew_id, status)
         VALUES ($1, $2, $3, 'held')
         ON CONFLICT (asset_id) WHERE status = 'held' DO NOTHING
         RETURNING asset_id`,
        [assetId, permitId, crewId],
      );
      if (ins.rowCount === 1) claimed += 1;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ClaimCollisionError();
      throw err;
    }
  }
  if (claimed !== assetIds.length) throw new ClaimCollisionError();
}

export async function grantClaim(input: GrantInput): Promise<GrantDecision> {
  const utterance = input.utterance.trim();
  if (!utterance) {
    return {
      kind: "escalated",
      permitId: null,
      crewId: input.crewId,
      utterance,
      reason: "Empty utterance. Escalate to human authority.",
      implicatedAssetIds: [],
      implicatedAssets: [],
      aliases: [],
      precedents: [],
      humanMustAuthorize: true,
    };
  }

  let embedding: number[];
  let parsed: ParsedRequest;
  try {
    // Parse is intent-only. Asset IDs in the model output are discarded.
    parsed = await parseUtterance(utterance);
    embedding = input.embedding ?? (await embedText(utterance));
  } catch (err) {
    const message =
      err instanceof MemoryUnavailableError
        ? err.message
        : `memory layer unavailable: ${(err as Error).message}`;
    return closed(input, utterance, message);
  }

  const vector = toVectorLiteral(embedding);

  if (parsed.intent !== "isolate") {
    const reason =
      parsed.intent === "release"
        ? "Release is a human-authorized status transition, not a new isolation claim. Escalate to human authority."
        : "Intent unclear. The agent does not invent an asset ID. Escalate to human authority.";
    const id = await writeRefusal({
      crewId: input.crewId,
      utterance,
      vector,
      reason,
      action: "escalate",
      implicated: [],
      aliases: [],
    });
    return {
      kind: "escalated",
      permitId: id,
      crewId: input.crewId,
      utterance,
      reason,
      implicatedAssetIds: [],
      implicatedAssets: [],
      aliases: [],
      precedents: [],
      humanMustAuthorize: true,
    };
  }

  const permitId = crypto.randomUUID();

  try {
    const result = await withSerializable(proposePool(), async (client) => {
      const { assets, aliases } = await resolveScope(client, vector);
      if (assets.length === 0) {
        const reason =
          "Alias resolution returned nothing. The agent does not invent an asset ID. Escalate to human authority.";
        await client.query(
          `INSERT INTO permits (
              id, crew_id, utterance, utterance_embedding, status, reason
            ) VALUES ($1, $2, $3, $4::vector, 'escalated', $5)`,
          [permitId, input.crewId, utterance, vector, reason],
        );
        await client.query(
          `INSERT INTO audit_events (permit_id, crew_id, action, detail)
           VALUES ($1, $2, 'escalate', $3::jsonb)`,
          [
            permitId,
            input.crewId,
            JSON.stringify({
              reason,
              aliases: aliases.slice(0, 8),
              parserIntent: parsed.intent,
            }),
          ],
        );
        return { kind: "empty" as const, assets, aliases, precedents: [], reason };
      }

      const assetIds = assets.map((a) => a.assetId);
      const precedents = await recallPrecedents(client, vector, assetIds);

      // Permit row first: isolation_claims.permit_id is a foreign key.
      // Claims follow in the same txn so a collision rolls both back.
      await client.query(
        `INSERT INTO permits (
            id, crew_id, utterance, utterance_embedding, status, reason
          ) VALUES ($1, $2, $3, $4::vector, 'claim_held', $5)`,
        [
          permitId,
          input.crewId,
          utterance,
          vector,
          "Claim held. Human authority must still authorize work.",
        ],
      );
      await claimAssets(client, assetIds, permitId, input.crewId);

      await client.query(
        `INSERT INTO audit_events (permit_id, crew_id, action, detail)
         VALUES ($1, $2, 'grant', $3::jsonb)`,
        [
          permitId,
          input.crewId,
          JSON.stringify({
            implicated: assets.map((a) => a.code),
            aliases: aliases.filter((a) => a.distance < COSINE_DISTANCE_CUTOFF),
          }),
        ],
      );

      return { kind: "held" as const, assets, aliases, precedents };
    });

    if (result.kind === "empty") {
      return {
        kind: "escalated",
        permitId,
        crewId: input.crewId,
        utterance,
        reason: result.reason,
        implicatedAssetIds: [],
        implicatedAssets: [],
        aliases: result.aliases,
        precedents: [],
        humanMustAuthorize: true,
      };
    }

    return decisionFromAssets(result.assets, result.aliases, {
      kind: "claim_held",
      permitId,
      crewId: input.crewId,
      utterance,
      reason: "Claim held. Human authority must still authorize work.",
      precedents: result.precedents,
    });
  } catch (err) {
    if (err instanceof MemoryUnavailableError) {
      return closed(input, utterance, err.message);
    }

    const dbDown =
      (err as { code?: string }).code === "ECONNREFUSED" ||
      /connect|unavailable|timeout/i.test((err as Error).message || "");
    if (dbDown || isRetryError(err)) {
      return closed(
        input,
        utterance,
        dbDown
          ? "Isolation memory is unreachable"
          : "Isolation memory could not serialize this grant",
      );
    }

    if (!(err instanceof ClaimCollisionError) && !isUniqueViolation(err)) {
      throw err;
    }
  }

  // Mutex collision: the grant txn rolled back. Name the holder, then refuse.
  const scopeClient = await proposePool().connect();
  let assets: ResolvedAsset[] = [];
  let aliases: AliasHit[] = [];
  try {
    await scopeClient.query("BEGIN");
    await scopeClient.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
    const resolved = await resolveScope(scopeClient, vector);
    assets = resolved.assets;
    aliases = resolved.aliases;
    await scopeClient.query("COMMIT");
  } catch {
    try {
      await scopeClient.query("ROLLBACK");
    } catch {
      // ignore
    }
  } finally {
    scopeClient.release();
  }

  const holder = await lookupHolder(
    proposePool(),
    assets.map((a) => a.assetId),
  );
  const reason = holder
    ? `Refused. ${holder.crewName} holds the isolation on this asset under permit ${holder.permitId}.`
    : "Refused. Another crew already holds a live isolation claim on an implicated asset.";

  const refusedId = await writeRefusal({
    crewId: input.crewId,
    utterance,
    vector,
    reason,
    action: "refuse",
    implicated: assets,
    aliases,
    collidingPermitId: holder?.permitId,
  });

  return decisionFromAssets(assets, aliases, {
    kind: "refused",
    permitId: refusedId,
    crewId: input.crewId,
    utterance,
    reason,
    holdingCrewName: holder?.crewName,
    collidingPermitId: holder?.permitId,
    collidingUtterance: holder?.utterance,
  });
}

export async function releaseClaim(permitId: string): Promise<{
  ok: boolean;
  reason: string;
}> {
  try {
    await withSerializable(executePool(), async (client) => {
      const permit = await client.query<{ id: string; crew_id: string; status: string }>(
        `SELECT id, crew_id, status FROM permits WHERE id = $1`,
        [permitId],
      );
      if (!permit.rows[0]) {
        throw new Error("permit not found");
      }
      await client.query(
        `UPDATE isolation_claims
         SET status = 'released', released_at = now()
         WHERE permit_id = $1 AND status = 'held'`,
        [permitId],
      );
      await client.query(
        `UPDATE permits
         SET status = 'released', released_at = now()
         WHERE id = $1`,
        [permitId],
      );
      await client.query(
        `INSERT INTO audit_events (permit_id, crew_id, action, detail)
         VALUES ($1, $2, 'release', '{}'::jsonb)`,
        [permitId, permit.rows[0].crew_id],
      );
    });
    return { ok: true, reason: "Isolation released." };
  } catch (err) {
    return {
      ok: false,
      reason: `Release failed: ${(err as Error).message}. Work stays locked.`,
    };
  }
}

export async function handoverState() {
  const res = await readPool().query<{
    asset_code: string;
    canonical_name: string;
    crew_name: string;
    permit_id: string;
    utterance: string;
    claimed_at: string;
  }>(
    `SELECT
        a.code AS asset_code,
        a.canonical_name,
        cr.name AS crew_name,
        p.id AS permit_id,
        p.utterance,
        c.claimed_at::STRING AS claimed_at
     FROM isolation_claims c
     JOIN assets a ON a.id = c.asset_id
     JOIN permits p ON p.id = c.permit_id
     JOIN crews cr ON cr.id = c.crew_id
     WHERE c.status = 'held'
     ORDER BY c.claimed_at`,
  );
  return res.rows;
}

export async function listCrews() {
  const res = await readPool().query<{ id: string; name: string }>(
    `SELECT id, name FROM crews ORDER BY name`,
  );
  return res.rows;
}

export type AuditJoinRow = {
  occurred_at: string;
  action: string;
  crew_id: string;
  crew_name: string | null;
  permit_id: string;
  detail: unknown;
  cluster_user: string | null;
  statement: string | null;
  event_timestamp: string | null;
};

const AUDIT_JOIN_SQL = `
SELECT
    e.occurred_at::STRING AS occurred_at,
    e.action,
    e.crew_id::STRING AS crew_id,
    cr.name AS crew_name,
    e.permit_id::STRING AS permit_id,
    e.detail,
    a.payload->>'user' AS cluster_user,
    a.payload->>'statement' AS statement,
    (a.payload->>'timestamp')::STRING AS event_timestamp
 FROM audit_events e
 LEFT JOIN crews cr ON cr.id = e.crew_id
 LEFT JOIN LATERAL (
   SELECT payload
   FROM audit_ccloud
   WHERE (payload->>'timestamp')::timestamptz
         BETWEEN e.occurred_at - INTERVAL '8 seconds'
         AND e.occurred_at + INTERVAL '8 seconds'
   ORDER BY abs(
     extract(epoch FROM (payload->>'timestamp')::timestamptz - e.occurred_at)
   )
   LIMIT 1
 ) a ON true
`;

export async function auditJoin(permitId: string): Promise<AuditJoinRow[]> {
  const res = await readPool().query<AuditJoinRow>(
    `${AUDIT_JOIN_SQL} WHERE e.permit_id = $1 ORDER BY e.occurred_at`,
    [permitId],
  );
  return res.rows;
}

export async function listRecentAudit(limit = 40): Promise<AuditJoinRow[]> {
  const res = await readPool().query<AuditJoinRow>(
    `${AUDIT_JOIN_SQL} ORDER BY e.occurred_at DESC LIMIT $1`,
    [limit],
  );
  return res.rows;
}
