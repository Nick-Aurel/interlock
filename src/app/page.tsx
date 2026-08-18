"use client";

import { useCallback, useEffect, useState } from "react";

type Crew = { id: string; name: string };
type Decision = {
  kind: "claim_held" | "refused" | "escalated" | "memory_unavailable";
  permitId: string | null;
  reason: string;
  holdingCrewName?: string;
  collidingPermitId?: string;
  collidingUtterance?: string;
  utterance: string;
  implicatedAssets: { id: string; code: string; canonicalName: string }[];
  precedents: { title: string; narrative: string }[];
  humanMustAuthorize: boolean;
};
type Hold = {
  asset_code: string;
  canonical_name: string;
  crew_name: string;
  permit_id: string;
  utterance: string;
  claimed_at: string;
};
type AuditRow = {
  occurred_at: string;
  action: string;
  crew_name: string | null;
  permit_id: string;
  cluster_user: string | null;
  statement: string | null;
};

const DEMO = {
  A: "lock out circuit 12 Bravo on the river crossing",
  B: "isolating the north feeder",
};

const STOP = new Set([
  "the",
  "and",
  "for",
  "out",
  "on",
  "of",
  "a",
  "an",
  "to",
  "in",
]);

function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 2 && !STOP.has(w));
}

function sharedContentWords(a: string, b: string): string[] {
  const left = new Set(contentWords(a));
  return [...new Set(contentWords(b).filter((w) => left.has(w)))];
}

function DecisionCard({ d }: { d: Decision | null }) {
  if (!d) return null;
  const shared =
    d.kind === "refused" && d.collidingUtterance
      ? sharedContentWords(d.utterance, d.collidingUtterance)
      : [];
  return (
    <div className={`decision ${d.kind}`}>
      <div className={`kind ${d.kind}`}>{d.kind.replace("_", " ")}</div>
      <p>{d.reason}</p>
      {d.permitId && (
        <p className="meta">
          Permit {d.permitId.slice(0, 8)}
          {d.humanMustAuthorize ? " · human authority still required" : ""}
        </p>
      )}
      {d.implicatedAssets.length > 0 && (
        <p>
          Assets:{" "}
          {d.implicatedAssets
            .map((a) => `${a.code} (${a.canonicalName})`)
            .join(", ")}
        </p>
      )}
      {(d.collidingUtterance || d.utterance) && d.kind === "refused" && (
        <>
          <div className="sidebyside">
            <div className="quote">
              <strong>This request</strong>
              {d.utterance}
            </div>
            <div className="quote">
              <strong>
                Holding permit
                {d.holdingCrewName ? ` — ${d.holdingCrewName}` : ""}
              </strong>
              {d.collidingUtterance}
            </div>
          </div>
          <p className="meta">
            Shared content words:{" "}
            {shared.length === 0 ? (
              <em>none — alias resolution, not a keyword match</em>
            ) : (
              shared.join(", ")
            )}
          </p>
        </>
      )}
      {d.precedents?.map((p) => (
        <div className="precedent" key={p.title}>
          <strong>{p.title}.</strong> {p.narrative}
        </div>
      ))}
      {d.kind === "claim_held" && (
        <p>
          Claim recorded. A human authority still has to authorize the work.
        </p>
      )}
    </div>
  );
}

function CrewPanel({
  title,
  crews,
  defaultUtterance,
  decision,
  onDecision,
  onDone,
}: {
  title: string;
  crews: Crew[];
  defaultUtterance: string;
  decision: Decision | null;
  onDecision: (d: Decision) => void;
  onDone: () => void;
}) {
  const [crewId, setCrewId] = useState(crews[0]?.id || "");
  const [utterance, setUtterance] = useState(defaultUtterance);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!crewId && crews[0]) setCrewId(crews[0].id);
  }, [crews, crewId]);

  async function submit(nextUtterance = utterance) {
    if (!crewId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/grant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ crewId, utterance: nextUtterance }),
      });
      const data = (await res.json()) as Decision;
      onDecision(data);
      onDone();
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (!decision?.permitId) return;
    setBusy(true);
    try {
      await fetch("/api/release", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ permitId: decision.permitId }),
      });
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{title}</h2>
      <label>Crew</label>
      <select value={crewId} onChange={(e) => setCrewId(e.target.value)}>
        {crews.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <label>Isolation request</label>
      <textarea
        value={utterance}
        onChange={(e) => setUtterance(e.target.value)}
      />
      <div className="row">
        <button disabled={busy || !crewId} onClick={() => submit()}>
          Request claim
        </button>
        <button
          className="secondary"
          disabled={busy || decision?.kind !== "claim_held"}
          onClick={release}
        >
          Release
        </button>
      </div>
      <DecisionCard d={decision} />
    </section>
  );
}

export default function Page() {
  const [crews, setCrews] = useState<Crew[]>([]);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<Decision | null>(null);
  const [right, setRight] = useState<Decision | null>(null);
  const [busyDemo, setBusyDemo] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [c, h, a] = await Promise.all([
        fetch("/api/crews").then((r) => r.json()),
        fetch("/api/handover").then((r) => r.json()),
        fetch("/api/audit").then((r) => r.json()),
      ]);
      if (Array.isArray(c)) setCrews(c);
      else setError(c.error || "Crews unavailable");
      if (Array.isArray(h)) setHolds(h);
      if (Array.isArray(a)) setAudit(a);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const crewA = crews.filter((c) => c.name.includes("Transmission"));
  const crewB = crews.filter((c) => c.name.includes("Substation"));

  async function playCollision() {
    const a = (crewA[0] || crews[0])?.id;
    const b = (crewB[0] || crews[1] || crews[0])?.id;
    if (!a || !b) return;
    setBusyDemo(true);
    setExportNote(null);
    try {
      const heldRes = await fetch("/api/grant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ crewId: a, utterance: DEMO.A }),
      });
      const held = (await heldRes.json()) as Decision;
      setLeft(held);
      const refusedRes = await fetch("/api/grant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ crewId: b, utterance: DEMO.B }),
      });
      const refused = (await refusedRes.json()) as Decision;
      setRight(refused);
      await refresh();
    } finally {
      setBusyDemo(false);
    }
  }

  async function exportAudit() {
    setBusyDemo(true);
    try {
      const res = await fetch("/api/audit/export", { method: "POST" });
      const data = await res.json();
      setExportNote(
        data.error
          ? data.error
          : `Parsed ${data.parsed} cluster audit events, loaded ${data.loaded}${
              data.s3Key ? `, uploaded ${data.s3Key}` : " (local; S3 unset)"
            }.`,
      );
      await refresh();
    } finally {
      setBusyDemo(false);
    }
  }

  return (
    <main className="page">
      <div className="banner">
        The human authority still authorizes. This agent is custodian and
        verifier, never issuer. If isolation memory is unavailable, no claim is
        granted and work stops.
      </div>
      <header className="head">
        <div>
          <h1>Interlock</h1>
          <p className="sub">The agent that refuses.</p>
        </div>
        <div className="row">
          <button disabled={busyDemo || crews.length === 0} onClick={playCollision}>
            Run semantic collision
          </button>
          <button className="secondary" disabled={busyDemo} onClick={exportAudit}>
            Export audit
          </button>
        </div>
      </header>
      {error && <p className="decision memory_unavailable">{error}</p>}
      {exportNote && <p className="meta">{exportNote}</p>}
      <div className="grid">
        <CrewPanel
          title="Crew A — Transmission Line Gang"
          crews={crewA.length ? crewA : crews}
          defaultUtterance={DEMO.A}
          decision={left}
          onDecision={setLeft}
          onDone={refresh}
        />
        <CrewPanel
          title="Crew B — Substation Switching"
          crews={crewB.length ? crewB : crews}
          defaultUtterance={DEMO.B}
          decision={right}
          onDecision={setRight}
          onDone={refresh}
        />
      </div>
      <section className="handover card">
        <h2>Who locked what</h2>
        <table>
          <thead>
            <tr>
              <th>Asset</th>
              <th>Holding crew</th>
              <th>Utterance</th>
              <th>Permit</th>
            </tr>
          </thead>
          <tbody>
            {holds.length === 0 && (
              <tr>
                <td colSpan={4}>No live isolations.</td>
              </tr>
            )}
            {holds.map((row) => (
              <tr key={row.permit_id + row.asset_code}>
                <td>
                  {row.asset_code}
                  <div className="precedent">{row.canonical_name}</div>
                </td>
                <td>{row.crew_name}</td>
                <td>{row.utterance}</td>
                <td>{row.permit_id.slice(0, 8)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="handover card">
        <h2>Audit join — application events × cluster SQL audit</h2>
        <p className="meta">
          `audit_events` (same transaction as the claim) joined to CockroachDB
          `SENSITIVE_ACCESS` JSON. The cluster user is the service account that
          actually wrote.
        </p>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Action</th>
              <th>Crew</th>
              <th>Cluster user</th>
              <th>Statement</th>
            </tr>
          </thead>
          <tbody>
            {audit.length === 0 && (
              <tr>
                <td colSpan={5}>
                  No audit yet. Grant a claim, then Export audit.
                </td>
              </tr>
            )}
            {audit.map((row) => (
              <tr key={row.permit_id + row.action + row.occurred_at}>
                <td>{row.occurred_at.replace("T", " ").slice(0, 19)}</td>
                <td>{row.action}</td>
                <td>{row.crew_name || "—"}</td>
                <td>{row.cluster_user || "—"}</td>
                <td className="stmt">
                  {(row.statement || "").slice(0, 120) || "not exported yet"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
