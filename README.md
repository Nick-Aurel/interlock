# Interlock

**Agentic permit-to-work custodian. The agent that refuses.**

> Two crews acting on divergent isolation state is how people die in the field.
> Interlock is an agent whose only job is to make sure that state is never
> divergent — and it fails closed.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

| | |
|---|---|
| **Demo video (2:xx)** | LINK — YouTube or Vimeo, public. Recording card: [docs/demo-shots.md](docs/demo-shots.md) |
| **Live demo** | `http://localhost:3000` after `npm run dev` |
| **Architecture diagram** | [docs/architecture.png](docs/architecture.png) |
| **Demo stills** | [docs/shots/](docs/shots/) |

---

## Why this exists

Permit-to-work exists because isolating the wrong equipment, or two crews
assuming they hold the same isolation, kills people. The concrete failure is
not a missing form. It is two crews acting on the same asset under two
different beliefs about who holds the lock: one crew working on a feeder they
think is dead, another removing the lock they think is theirs.

Crews do not speak in asset IDs. They speak in plain language and local
nicknames — "the north feeder," "the valve by the pump house," "the breaker
we locked last Tuesday." Reconciling that utterance against authoritative lock
state is exactly the work an agent can do and a form cannot. The agent is
custodian and conflict-blocker. A human authority still authorizes.

If the custodian's memory is unavailable or divergent, the agent is not
degraded — it is dangerous. An isolation decision made from stale or missing
state is worse than no decision at all. So Interlock fails closed: no memory,
no permit, work stops.

---

## The core invariant

> Two crews must never hold conflicting isolation state on the same asset.
> If the memory layer is unavailable, no permit is issued and work stops.

Failing closed is a design choice, not a missing feature. An agent that
guesses lock state is not a degraded custodian. It is an unsafe one.

---

## How memory works

A permit grant is one serializable transaction. Two mechanisms run inside it.
Neither is optional, and neither is allowed to commit without the other.

**Alias resolution** is approximate and vector-based. It is load-bearing for
*scope*. It turns "isolating the north feeder" into the set of asset IDs that
utterance implicates. It never decides whether a conflict exists.

**The mutex** is exact-key claim rows. It is load-bearing for *correctness*.
Approximate search never decides the conflict. A unique constraint on the
held claim for an asset is the thing that makes two concurrent grants collide.

Both must happen in one serializable transaction because a permit issued
*between* resolution and claim could introduce an alias the resolver never
saw. That window is the vulnerability. Closing it is the technical claim.

```sql
BEGIN;

SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;

-- Alias resolution: approximate, vector-based, load-bearing for SCOPE.
-- Turns "isolating the north feeder" into the implicated asset IDs.
-- This SELECT never decides whether a conflict exists.
WITH resolved AS (
  SELECT
    a.asset_id,
    al.alias,
    al.embedding <=> $1 AS distance
  FROM aliases al
  JOIN assets a ON a.id = al.asset_id
  ORDER BY al.embedding <=> $1
  LIMIT 8
),
implicated AS (
  SELECT DISTINCT asset_id
  FROM resolved
  WHERE distance < $2
)
SELECT asset_id FROM implicated;
-- Application: empty set → ROLLBACK, refuse, escalate to human authority.

-- Precedent recall lives here so a near-miss is never stale relative
-- to the lock it is about to be checked against.
SELECT
  p.id,
  p.narrative,
  p.embedding <=> $1 AS distance
FROM precedents p
WHERE p.asset_id IN (SELECT asset_id FROM implicated)
ORDER BY p.embedding <=> $1
LIMIT 5;

-- The mutex: exact-key claim rows, load-bearing for CORRECTNESS.
-- Partial unique index on (asset_id) WHERE status = 'held' is the lock.
-- ON CONFLICT DO NOTHING + row-count check: any miss is a live holder.
INSERT INTO isolation_claims (asset_id, permit_id, crew_id, status, claimed_at)
SELECT i.asset_id, $3, $4, 'held', now()
FROM implicated i
ON CONFLICT (asset_id) WHERE status = 'held'
DO NOTHING
RETURNING asset_id;
-- Application: RETURNING count < implicated count → ROLLBACK, refuse,
-- audit both the grant and the refusal.

INSERT INTO permits (id, crew_id, utterance, status, granted_at)
VALUES ($3, $4, $5, 'held', now());

INSERT INTO audit_events (permit_id, crew_id, action, detail)
VALUES ($3, $4, 'grant', $6);

COMMIT;
```

**Why not Postgres plus a vector store?**

- Serializability with a single primary means the failover window is the
  corruption window. There is no multi-region write path. Two crews acting
  on divergent isolation state during that window is the failure Interlock
  exists to prevent.
- Precedent embeddings live in the same database as the state they qualify,
  so a retrieved near-miss is never stale relative to the lock it is checked
  against.
- A separate vector store cannot participate in the grant transaction at all.
  Split resolution from claim and the window between them is architectural,
  not tunable.

---

## Data model

One line each on purpose. The uniqueness guarantee lives on the claim, not
on the vector.

| Table | Purpose |
|---|---|
| `assets` | Canonical equipment identity. The thing the mutex keys on. |
| `aliases` | Local names and nicknames for an asset, each with a vector column. Scope, not correctness. |
| `isolation_claims` | Exact-key held-lock rows. Partial unique index on `asset_id WHERE status = 'held'` is the uniqueness guarantee. |
| `permits` | The crew-facing grant or refusal. Issued only after claims commit. |
| `precedents` | Prior permits and near-miss narratives with a vector column, same database as the lock they qualify. |
| `audit_events` | Append-only record of every grant, refusal, and escalation. Joined to `ccloud` audit JSON. |
| `crews` | Who is asking, who is holding, who must be named in a refusal. |

```mermaid
erDiagram
    assets ||--o{ aliases : "named as"
    assets ||--o{ isolation_claims : "held on"
    assets ||--o{ precedents : "qualified by"
    crews ||--o{ permits : "requests"
    crews ||--o{ isolation_claims : "holds"
    permits ||--o{ isolation_claims : "covers"
    permits ||--o{ audit_events : "emits"
    aliases {
        uuid id PK
        uuid asset_id FK
        string alias
        vector embedding
    }
    isolation_claims {
        uuid id PK
        uuid asset_id FK
        uuid permit_id FK
        string status
    }
    precedents {
        uuid id PK
        uuid asset_id FK
        string narrative
        vector embedding
    }
```

Vector columns live on `aliases` and `precedents`. They are retrieved inside
the grant transaction. They do not carry uniqueness. Uniqueness is the
partial unique index on `isolation_claims (asset_id) WHERE status = 'held'`.

---

## CockroachDB tools used

| Tool | What the agent does with it |
|---|---|
| Distributed Vector Indexing | Alias resolution inside the grant transaction; precedent and near-miss recall against the same snapshot as the claim insert |
| `ccloud` CLI | Service-account and RBAC provisioning; audit-log export to S3; node termination for the mid-transaction resilience test |
| Cloud Managed MCP Server | Read-only inspection and auditor queries — who holds what, why a permit was refused, what precedent was retrieved |

**On MCP scope:** writes never traverse MCP. Read-only mode is honored rather
than disabled. The write path is the safety-critical path. It belongs behind
an explicit, audited, least-privilege service account — not behind a tool
channel whose default contract is inspection. MCP is the auditor's eye, not
the custodian's hand.

---

## AWS services used

| Service | Role |
|---|---|
| Bedrock | Embeddings for alias resolution and precedent recall; request parsing from crew utterance into a grant attempt |
| Lambda | Permit mediation execution — one invocation per request, one serializable grant transaction |
| S3 | Audit log and evidence export (`ccloud` audit JSON plus application `audit_events`) |

---

## Production readiness

### Access control

Three service accounts. No account holds two roles.

| Account | Grants | Used for |
|---|---|---|
| `agent-read` | `SELECT` on `assets`, `aliases`, `isolation_claims`, `permits`, `precedents`, `audit_events`, `crews` | MCP Server, auditor queries, crew inspection |
| `agent-propose` | `SELECT` on resolution tables; `INSERT` on `isolation_claims`, `permits`, `audit_events` | The grant transaction. Cannot release a lock, cannot mutate outcomes. |
| `agent-execute` | `UPDATE` on `isolation_claims` and `permits` where status transitions off `held`; `INSERT` on `audit_events` | Release and close-out only, after human authority. |

Provisioning (the agent runs this via `ccloud`; it is not a human clickpath):

```bash
ccloud sql --cluster "${CLUSTER_ID}" --execute "
  CREATE USER IF NOT EXISTS \"agent-read\" WITH PASSWORD NULL;
  CREATE USER IF NOT EXISTS \"agent-propose\" WITH PASSWORD NULL;
  CREATE USER IF NOT EXISTS \"agent-execute\" WITH PASSWORD NULL;

  GRANT SELECT ON TABLE
    assets, aliases, isolation_claims, permits, precedents, audit_events, crews
    TO \"agent-read\";

  GRANT SELECT ON TABLE
    assets, aliases, isolation_claims, permits, precedents, crews
    TO \"agent-propose\";
  GRANT INSERT ON TABLE isolation_claims, permits, audit_events
    TO \"agent-propose\";

  GRANT SELECT ON TABLE isolation_claims, permits TO \"agent-execute\";
  GRANT UPDATE ON TABLE isolation_claims, permits TO \"agent-execute\";
  GRANT INSERT ON TABLE audit_events TO \"agent-execute\";
"
```

SQL clients for the grant path authenticate as `agent-propose`. MCP is bound
to `agent-read` and left in read-only mode.

### Observability

Every grant, refusal, empty-resolution escalation, and release is written to
`audit_events` in the same transaction as the state change. Cluster-level
statements on those tables are captured with `EXPERIMENTAL_AUDIT` and exported
via `ccloud` as JSON to S3.

Enable table audit:

```sql
ALTER TABLE isolation_claims EXPERIMENTAL_AUDIT SET READ WRITE;
ALTER TABLE permits EXPERIMENTAL_AUDIT SET READ WRITE;
ALTER TABLE audit_events EXPERIMENTAL_AUDIT SET WRITE;
```

Export:

```bash
ccloud log-export create \
  --cluster "${CLUSTER_ID}" \
  --type audit \
  --sink-uri "s3://${AUDIT_BUCKET}/ccloud-audit/?AWS_ACCESS_KEY_ID=${AWS_ACCESS_KEY_ID}&AWS_SECRET_ACCESS_KEY=${AWS_SECRET_ACCESS_KEY}"
```

Join application events to cluster audit JSON on statement timestamp and
session user. This is the query the demo runs on camera:

```sql
SELECT
  e.occurred_at,
  e.action,
  e.crew_id,
  e.permit_id,
  e.detail,
  a.statement,
  a.user_name AS cluster_user,
  a.event_timestamp
FROM audit_events e
JOIN crdb_internal.cluster_statement_statistics s
  ON s.aggregated_ts BETWEEN e.occurred_at - INTERVAL '2 seconds'
                         AND e.occurred_at + INTERVAL '2 seconds'
JOIN (
  -- ccloud audit JSON landed in S3, loaded to audit_ccloud for the join
  SELECT
    (payload->>'timestamp')::timestamptz AS event_timestamp,
    payload->>'user' AS user_name,
    payload->>'statement' AS statement
  FROM audit_ccloud
) a ON a.event_timestamp BETWEEN e.occurred_at - INTERVAL '2 seconds'
                            AND e.occurred_at + INTERVAL '2 seconds'
WHERE e.permit_id = $1
ORDER BY e.occurred_at;
```

### What happens when things go wrong

| Failure | Behavior |
|---|---|
| Node loss mid-transaction | Transaction completes on a surviving leaseholder; permit still issues if the grant is valid |
| Cluster unreachable | Fail closed — no permit issued, explicit error to crew |
| Embedding service unavailable | Fail closed — resolution cannot be trusted, so scope cannot be trusted |
| Alias resolution returns nothing | Refuse and escalate to human authority. The agent does not invent an asset ID. |
| Two simultaneous requests, same asset | One grant, one refusal; both audited. The partial unique index, not the vector search, is the reason. |

The concurrency test fires two grant requests against the same implicated
asset in the same millisecond — the semantic-collision seed, "north feeder"
vs "NF-12," resolving to one `asset_id`. It proves one `held` claim, one
`refused` permit, and two `audit_events` rows. The vector search may return
the same candidates to both; only the claim insert serializes the outcome.

---

## Setup

Prerequisites: CockroachDB Cloud cluster (or `cockroach demo` for local),
AWS credentials with Bedrock and S3 access, Node.js 20+, `ccloud` CLI
authenticated.

### 1. Clone and environment

```bash
git clone <repo-url> interlock
cd interlock
cp .env.example .env
```

Required variables (see `.env.example`):

```
DATABASE_URL=postgresql://agent-propose@<host>:26257/interlock?sslmode=verify-full
MCP_DATABASE_URL=postgresql://agent-read@<host>:26257/interlock?sslmode=verify-full
CLUSTER_ID=
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
BEDROCK_EMBEDDING_MODEL=amazon.titan-embed-text-v2:0
BEDROCK_PARSE_MODEL=anthropic.claude-sonnet-4-20250514-v1:0
AUDIT_BUCKET=interlock-audit
```

### 2. Provision the cluster and service accounts

```bash
# Local 3-node cluster (shot 1 kills node 3 mid-grant)
npm run cluster:start

# Or CockroachDB Cloud:
ccloud cluster create interlock --plan standard --region us-east-1
# record CLUSTER_ID, then:
./scripts/provision-rbac.sh
```

### 3. Schema and seed

```bash
npm install
npm run migrate
npm run seed
```

Seed data includes the semantic-collision case from the demo: asset `NF-12`
(canonical "North Feeder 12") with aliases `"north feeder"`, `"NF-12"`, and
`"the north line"`. Crew A holds no lock. Crew B's utterance `"isolating the
north feeder"` and Crew A's `"locking NF-12"` resolve to the same `asset_id`.
That is the race the concurrency test and the demo both run.

### 4. Run locally

```bash
npm run dev
```

Crew UI on `http://localhost:3000`. Grant path talks to CockroachDB as
`agent-propose`. MCP inspector talks as `agent-read`.

Shot 3 in one click: **Run semantic collision**. Shot 4: **Export audit**.
Recording order for the four video shots: [docs/demo-shots.md](docs/demo-shots.md).

```bash
npm run kill-node          # shot 1, while a grant is in flight
npm run export:audit       # parse SQL-audit logs, upload S3, load join table
npm run capture:shots      # regenerate stills in docs/shots/
```

### 5. Deploy

```bash
# Lambda mediation (same grantClaim() as the Next.js route)
npm run deploy:lambda

# Audit export: SQL-audit logs → JSON → S3 → audit_ccloud join
./scripts/export-audit.sh
```

---

## Limitations and honest scoping

- The human authority still authorizes. The agent never issues a permit
  unilaterally. It grants or refuses the *claim*; a person signs the work.
- Built in hackathon timeframe. Not certified for real field use. A real
  deployment would require a certification path measured in months — HAZOP,
  SIL arguments, and an operations procedure that treats the agent as a
  custodian inside an existing permit-to-work system, not a replacement for
  one.
- Voice input is out of scope. The demo is text. The product claim does not
  depend on ASR quality.
- There is no integration with physical lockout-tagout hardware. Isolation
  state in Interlock is the *record of* a lock, not the lock.
- Approximate alias resolution can under-scope (miss an implicated asset) or
  over-scope (implicate a neighbor). Under-scope is treated as empty-or-weak
  resolution and refused. Over-scope fails closed toward blocking extra work,
  which is the conservative error. Tuning recall is not a solved problem here.
- Multi-region active-active permit issuance across two utilities is not
  built. The architecture assumes one cluster of record for one isolation
  domain.

---

## Feedback on the CockroachDB AI tooling

Vector search inside a `SERIALIZABLE` transaction is the load-bearing trick,
and the docs do not say out loud the thing that matters for this design:
an ANN result is not a lockable predicate range. Two concurrent grants can
retrieve similar aliases and still not conflict at the isolation layer unless
they write the same exact claim key. Interlock therefore uses the vector
index only to compute scope, and a partial unique index on `isolation_claims`
to compute correctness. That split should be in the vector-indexing examples.
It is the difference between "we put embeddings in CockroachDB" and "the
embedding cannot lie about a lock."

`ccloud`'s noun-verb CLI and JSON output made service-account provisioning
and the node-kill drill scriptable without a control-plane UI. The audit-log
export path is real; joining it to application `audit_events` still takes a
timestamp window rather than a shared request ID, which is the join the
observability section above has to paper over.

The Managed MCP Server's default read-only mode is the right default for a
safety-critical write path. Honoring it, rather than disabling it so the
demo can write through MCP, is the integration. Writes belong on
`agent-propose` over SQL. MCP belongs on `agent-read`. That is not a
limitation of the tool. It is the tool working.

---

## License

MIT. See [LICENSE](LICENSE).
