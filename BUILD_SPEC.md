# BUILD_SPEC.md — Interlock

Agentic permit-to-work custodian. CockroachDB × AWS hackathon submission.

This file is the single source of truth for the build. It contains no rejected
alternatives, no rubric scores, and no judge commentary — those belong to the
ideation phase and are deliberately excluded so they cannot distort
implementation decisions.

---

## What we are building

An agent that acts as **custodian of authoritative isolation state** for
hazardous field operations (gas and electric utilities, water treatment,
elevator service, wind maintenance).

Crews request equipment isolations in plain language. The agent:

1. Resolves the plain-language request to specific asset identifiers
2. Checks whether any of those assets are already isolated under an active permit
3. Grants or refuses, with a stated reason naming the holding crew
4. Recalls precedent from prior permits and near-miss narratives
5. Reconstructs who-locked-what for shift handover

**The human authority still authorizes. The agent is custodian and verifier,
never issuer.** This constraint is non-negotiable and must be visible in the UI
and stated in the README.

---

## The core invariant

> Two crews must never hold conflicting isolation state on the same asset.
> If the memory layer is unavailable, no permit is issued and work stops.

That second sentence is the point of the whole project. Do not add a degraded
fallback mode that issues permits without the memory layer. Failing closed is
the correct behavior and it is what makes the submission's thesis true.

---

## The grant transaction — read this twice

This is the architectural heart and it has been misread before. There are two
distinct mechanisms and they do different jobs.

```
BEGIN;  -- serializable

  -- 1. RESOLUTION (approximate, load-bearing for SCOPE)
  --    Embed the request text. Vector-search active isolations and the
  --    asset registry for semantic overlap. Output: a set of candidate
  --    asset_ids that this request plausibly implicates.
  --    This is what "isolating the north feeder" -> "line-12B" requires.

  -- 2. MUTEX (exact, load-bearing for CORRECTNESS)
  --    For each resolved asset_id, attempt to insert a claim row keyed on
  --    (asset_id) with a uniqueness guarantee. Any collision means refuse.
  --    Correctness rests here, on exact keys, never on ANN results.

  -- 3. Write the grant or the refusal, with the reason and the colliding
  --    permit reference.

COMMIT;
```

**Why both must be in the same transaction:** if resolution happens outside the
transaction, a permit issued between resolution and claim can introduce an alias
the resolver never saw. The window is the vulnerability. Search and claim
committing together is the entire technical claim of the submission.

**What must never happen:** approximate nearest-neighbour results deciding
whether a conflict exists. ANN recall is not 1.0. If a missed neighbour can
cause a double grant, the design is wrong — rework resolution to be
recall-oriented (over-fetch candidates, then verify exactly) rather than
precision-oriented.

### Feasibility gate — resolve before writing application code

Verify against current CockroachDB documentation, not from memory:

- [ ] Can a vector index query execute inside a `SERIALIZABLE` transaction?
- [ ] What isolation behavior does the vector index have with respect to
      concurrent writes to the indexed table?
- [ ] Does a vector index read participate in transaction conflict detection,
      or is it a snapshot read?

If any answer makes the single-transaction design impossible, stop and report
before proceeding. Do not silently split the transaction — that removes the
project's reason to exist.

---

## Schema sketch

Four tables. Keep it this small.

| Table | Purpose | Notes |
|---|---|---|
| `assets` | Asset registry with descriptions | Vector column on the description text for alias resolution |
| `permits` | Permit ledger: requester, crew, state, timestamps, request text | Vector column on request text for precedent recall |
| `isolation_claims` | The mutex | One live row per isolated asset, exact key on `asset_id`, FK to holding permit |
| `precedents` | Prior permits and near-miss narratives | Vector column; read-only recall path |

Every table gets an audit trail. Nothing is hard-deleted; permits are released
by state transition, not row removal.

---

## Required tooling (submission compliance)

### CockroachDB — three tools, honestly scoped

| Tool | What the agent actually does with it |
|---|---|
| **Distributed Vector Indexing** | Alias resolution inside the grant transaction; precedent and near-miss recall |
| **`ccloud` CLI** | Node kill for the resilience demo; audit-log export to S3; service-account and RBAC provisioning |
| **Cloud Managed MCP Server** | Read-only inspection and auditor path only. **Writes never traverse MCP.** Read-only mode is honored, never disabled. State this explicitly in the README — it is a credibility signal, not a limitation to hide. |

### AWS — three services

| Service | Role |
|---|---|
| **Bedrock** | Embeddings and the request-parsing agent |
| **Lambda** | Permit mediation execution |
| **S3** | Audit log and evidence export |

---

## Access control (do not skip — this is a scored criterion)

Three service accounts with genuinely distinct grants:

| Account | Grant | Used by |
|---|---|---|
| `agent-read` | SELECT only, via read-only MCP | Inspection, auditor queries, handover reconstruction |
| `agent-propose` | INSERT only on `permits` | Request intake |
| `agent-execute` | UPDATE only on `isolation_claims`, `permits` | Grant/refuse mediation |

Enable audit logging on the permit and claim tables. The demo joins that audit
output against `ccloud` audit-log JSON in S3, on camera.

---

## Demo requirements — build toward these four shots

The video is under 3 minutes and must need no narrator to make its point.

1. **Node kill mid-request.** Kill a node via `ccloud` while a permit request is
   in flight. The permit still issues. Show the terminal and the app side by side.
2. **Conflict refusal.** A second crew requests the same isolation. Refused on
   screen, naming the holding crew and quoting the colliding permit text.
3. **Semantic collision.** The refusal screen shows the request text and the
   colliding active permit side by side, sharing **no keywords**. This is the
   shot that proves the vector search is load-bearing. Pick the demo data
   specifically so this is dramatic.
4. **Audit join.** Database audit output joined against `ccloud` audit JSON,
   showing which service account did what.

Choose seed data for shot 3 first, then build backward. If the two descriptions
share obvious keywords, the shot proves nothing and the whole submission reads
as a UNIQUE constraint with an LLM in front.

---

## Build order

1. Feasibility gate above. Report findings before proceeding.
2. Schema + seed data, with shot 3's collision pair designed in from the start.
3. The grant transaction, in isolation, with a concurrency test that hammers it.
   Prove no double grant under contention before building any UI.
4. Service accounts and grants. Verify each account is actually restricted by
   attempting a forbidden operation.
5. Bedrock request parsing and embedding.
6. Minimal interface — text in, decision out, refusal reason visible. Plain and
   legible beats polished.
7. Audit export path to S3.
8. README (see `README_TEMPLATE.md` — this is a graded deliverable, not an
   afterthought).
9. Architecture diagram.
10. Record the four shots.

---

## Out of scope — do not build

- Any comparison implementation against Postgres + a separate vector store
- Load-testing harnesses
- Mobile or tablet UI
- Multi-tenant org modeling
- Authentication beyond what the service accounts require
- A degraded mode that issues permits without the memory layer

---

## Known risk

A judge names the pattern: *this is distributed mutual exclusion with an LLM in
front of it.* The only defense is that alias resolution is structurally inside
the grant transaction and visibly load-bearing in shot 3. Every design decision
that weakens that should be reversed.