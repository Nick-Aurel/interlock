"use client";

import { useEffect, useState } from "react";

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

const DEMO = {
  A: "lock out circuit 12 Bravo on the river crossing",
  B: "isolating the north feeder",
};

function DecisionCard({ d }: { d: Decision | null }) {
  if (!d) return null;
  return (
    <div className={`decision ${d.kind}`}>
      <div className={`kind ${d.kind}`}>{d.kind.replace("_", " ")}</div>
      <p>{d.reason}</p>
      {d.implicatedAssets.length > 0 && (
        <p>
          Assets:{" "}
          {d.implicatedAssets
            .map((a) => `${a.code} (${a.canonicalName})`)
            .join(", ")}
        </p>
      )}
      {(d.collidingUtterance || d.utterance) && d.kind === "refused" && (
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
  onDone,
}: {
  title: string;
  crews: Crew[];
  defaultUtterance: string;
  onDone: () => void;
}) {
  const [crewId, setCrewId] = useState(crews[0]?.id || "");
  const [utterance, setUtterance] = useState(defaultUtterance);
  const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);

  useEffect(() => {
    if (!crewId && crews[0]) setCrewId(crews[0].id);
  }, [crews, crewId]);

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch("/api/grant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ crewId, utterance }),
      });
      const data = (await res.json()) as Decision;
      setDecision(data);
      onDone();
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
        <button disabled={busy} onClick={submit}>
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
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [c, h] = await Promise.all([
        fetch("/api/crews").then((r) => r.json()),
        fetch("/api/handover").then((r) => r.json()),
      ]);
      if (Array.isArray(c)) setCrews(c);
      else setError(c.error || "Crews unavailable");
      if (Array.isArray(h)) setHolds(h);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const crewA = crews.filter((c) => c.name.includes("Transmission"));
  const crewB = crews.filter((c) => c.name.includes("Substation"));

  return (
    <main className="page">
      <div className="banner">
        The human authority still authorizes. This agent is custodian and
        verifier, never issuer. If isolation memory is unavailable, no claim is
        granted and work stops.
      </div>
      <h1>Interlock</h1>
      <p className="sub">The agent that refuses.</p>
      {error && <p className="decision memory_unavailable">{error}</p>}
      <div className="grid">
        <CrewPanel
          title="Crew A"
          crews={crewA.length ? crewA : crews}
          defaultUtterance={DEMO.A}
          onDone={refresh}
        />
        <CrewPanel
          title="Crew B"
          crews={crewB.length ? crewB : crews}
          defaultUtterance={DEMO.B}
          onDone={refresh}
        />
      </div>
      <section className="handover card" style={{ marginTop: 16 }}>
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
    </main>
  );
}
