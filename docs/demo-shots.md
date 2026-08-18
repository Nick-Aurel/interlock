# Four demo shots — recording card

Video is under 3 minutes and needs no narrator. Record the UI and a terminal side by side. Seed is already the shot-3 pair.

Reset between takes:

```bash
npx tsx scripts/reset-demo.ts
```

Crew UI: `http://localhost:3000`

## Shot 1 — Node kill mid-request

Terminal left, app right.

```bash
# in flight: click Request claim on Crew A
npm run kill-node
```

The claim still commits on a surviving node. Decision card shows **claim held**. Banner still says a human must authorize.

## Shot 2 — Conflict refusal

Crew A already holds `line-12B`. Crew B clicks Request claim with `isolating the north feeder`.

Screen must show **refused**, name **Transmission Line Gang**, and quote the colliding permit text.

## Shot 3 — Semantic collision

Same take as shot 2, hold on the side-by-side quotes:

- `lock out circuit 12 Bravo on the river crossing`
- `isolating the north feeder`

The line under the quotes must read **Shared content words: none**. That is the vector-index shot. Do not substitute utterances that share `feeder` or `12`.

Or click **Run semantic collision** and record the two cards filling in.

## Shot 4 — Audit join

Click **Export audit**. Scroll to **Audit join**. The table names `agent-propose` on the grant INSERT and `agent-execute` on a later release. That is the service-account shot.

If `CLUSTER_ID` and AWS keys are set, the same JSON lands in `s3://$AUDIT_BUCKET/ccloud-audit/`.

## Suggested cut

| Time | Picture |
|---|---|
| 0:00–0:15 | Banner + two crew panels |
| 0:15–0:50 | Shot 1, terminal kill, claim held |
| 0:50–1:40 | Shots 2 and 3, side-by-side utterances |
| 1:40–2:20 | Shot 4, cluster user column |
| 2:20–2:45 | Who locked what, then stop |
