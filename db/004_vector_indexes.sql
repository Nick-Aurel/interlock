-- VECTOR INDEX must be created while the tables are empty (or with
-- sql_safe_updates=false, which blocks writes during backfill).
-- Call this immediately after 001_schema.sql, before seed.

USE interlock;

SET CLUSTER SETTING feature.vector_index.enabled = true;

-- Allow backfill if seed already ran. Creating the index on an empty table
-- is preferred. This flag is safe for the hackathon dataset.
SET sql_safe_updates = false;

CREATE VECTOR INDEX IF NOT EXISTS aliases_embedding_idx
  ON aliases (embedding vector_cosine_ops);

CREATE VECTOR INDEX IF NOT EXISTS precedents_embedding_idx
  ON precedents (embedding vector_cosine_ops);
