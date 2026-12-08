-- Derived knowledge projections. Raw source tables are unchanged.
-- Idempotent: the runner records a checksum of this file.

CREATE TABLE IF NOT EXISTS knowledge_records (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  layer text NOT NULL,
  statement text NOT NULL,
  subject text,
  predicate text,
  object_text text,
  decision_status text,
  context text,
  alternatives text,
  rationale text,
  epistemic_status text NOT NULL,
  confidence numeric(4, 3) NOT NULL,
  extractor_name text NOT NULL,
  extractor_version text NOT NULL,
  source_object_id uuid NOT NULL REFERENCES source_objects (id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  conflict_with uuid REFERENCES knowledge_records (id) ON DELETE SET NULL,
  superseded_by uuid REFERENCES knowledge_records (id) ON DELETE SET NULL,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', statement)
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CONSTRAINT knowledge_layer CHECK (
    layer IN (
      'episodic',
      'project',
      'decision',
      'architectural',
      'semantic',
      'procedural'
    )
  ),
  CONSTRAINT knowledge_epistemic CHECK (
    epistemic_status IN ('observed', 'extracted', 'inferred', 'user_confirmed')
  ),
  CONSTRAINT knowledge_confidence CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT knowledge_statement_len CHECK (
    char_length(statement) BETWEEN 1 AND 2000
  ),
  CONSTRAINT knowledge_extractor CHECK (
    extractor_name = 'rules' AND extractor_version = 'v1'
  ),
  CONSTRAINT knowledge_decision_status CHECK (
    decision_status IS NULL
    OR decision_status IN ('proposed', 'accepted', 'superseded')
  )
);

CREATE TABLE IF NOT EXISTS entities (
  id uuid PRIMARY KEY,
  knowledge_record_id uuid NOT NULL REFERENCES knowledge_records (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entities_name_len CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT entities_kind_len CHECK (char_length(kind) BETWEEN 1 AND 64),
  CONSTRAINT entities_record_name UNIQUE (knowledge_record_id, name)
);

CREATE TABLE IF NOT EXISTS relations (
  id uuid PRIMARY KEY,
  knowledge_record_id uuid NOT NULL REFERENCES knowledge_records (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  from_name text NOT NULL,
  to_name text NOT NULL,
  predicate text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT relations_from_len CHECK (char_length(from_name) BETWEEN 1 AND 200),
  CONSTRAINT relations_to_len CHECK (char_length(to_name) BETWEEN 1 AND 200),
  CONSTRAINT relations_predicate_len CHECK (char_length(predicate) BETWEEN 1 AND 64)
);

CREATE TABLE IF NOT EXISTS extraction_runs (
  id uuid PRIMARY KEY,
  ingestion_id uuid NOT NULL REFERENCES ingestion_requests (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  source_object_id uuid NOT NULL REFERENCES source_objects (id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  extractor_name text NOT NULL,
  extractor_version text NOT NULL,
  status text NOT NULL,
  record_count integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT extraction_runs_status CHECK (
    status IN ('processing', 'extracted', 'failed')
  ),
  CONSTRAINT extraction_runs_attempts CHECK (attempts >= 0 AND attempts <= 3),
  CONSTRAINT extraction_runs_error_len CHECK (
    error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 64
  ),
  CONSTRAINT extraction_runs_extractor CHECK (
    extractor_name = 'rules' AND extractor_version = 'v1'
  ),
  CONSTRAINT extraction_runs_ingestion_version UNIQUE (ingestion_id, extractor_version)
);

CREATE INDEX IF NOT EXISTS knowledge_records_project_created_idx
  ON knowledge_records (project_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS knowledge_records_search_idx
  ON knowledge_records USING gin (search_vector);
