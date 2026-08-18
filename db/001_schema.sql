-- Interlock schema. Four load-bearing ideas, seven tables.
-- aliases and precedents carry VECTOR(1024) for scope and recall.
-- isolation_claims carries the exact-key mutex.
-- nothing is hard-deleted. Release is a status transition.
-- Create VECTOR INDEX on empty tables, then seed one row at a time.

CREATE DATABASE IF NOT EXISTS interlock;
USE interlock;

CREATE TABLE IF NOT EXISTS crews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name STRING NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code STRING NOT NULL UNIQUE,
  canonical_name STRING NOT NULL,
  description STRING NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES assets(id),
  alias STRING NOT NULL,
  embedding VECTOR(1024) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (asset_id, alias)
);

CREATE TABLE IF NOT EXISTS permits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_id UUID NOT NULL REFERENCES crews(id),
  utterance STRING NOT NULL,
  utterance_embedding VECTOR(1024),
  status STRING NOT NULL CHECK (
    status IN ('claim_held', 'refused', 'authorized', 'released', 'escalated')
  ),
  reason STRING,
  colliding_permit_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS isolation_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES assets(id),
  permit_id UUID NOT NULL REFERENCES permits(id),
  crew_id UUID NOT NULL REFERENCES crews(id),
  status STRING NOT NULL CHECK (status IN ('held', 'released')),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS precedents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES assets(id),
  title STRING NOT NULL,
  narrative STRING NOT NULL,
  embedding VECTOR(1024) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  permit_id UUID REFERENCES permits(id),
  crew_id UUID REFERENCES crews(id),
  action STRING NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Loaded ccloud / SQL-audit JSON for the shot-4 join.
CREATE TABLE IF NOT EXISTS audit_ccloud (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payload JSONB NOT NULL,
  loaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mutex: one live holder per asset. Released rows remain for the trail.
CREATE UNIQUE INDEX IF NOT EXISTS isolation_claims_held_asset
  ON isolation_claims (asset_id)
  WHERE status = 'held';

CREATE INDEX IF NOT EXISTS isolation_claims_permit_idx
  ON isolation_claims (permit_id);

CREATE INDEX IF NOT EXISTS permits_status_idx
  ON permits (status);

CREATE INDEX IF NOT EXISTS audit_events_permit_idx
  ON audit_events (permit_id);

CREATE INDEX IF NOT EXISTS audit_events_occurred_idx
  ON audit_events (occurred_at);
