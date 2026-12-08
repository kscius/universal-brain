-- Foundation schema. Derived indexes and memory tables arrive in later milestones.
-- This migration must stay idempotent: the runner also records a checksum.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS persistence_markers (
  id uuid PRIMARY KEY,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT persistence_markers_label_len CHECK (char_length(label) BETWEEN 1 AND 200)
);
