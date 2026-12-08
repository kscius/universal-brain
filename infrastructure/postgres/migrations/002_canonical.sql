-- Canonical tenant, source, and outbox tables. Idempotent: the runner also records a checksum.

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizations_name_len CHECK (char_length(name) BETWEEN 1 AND 200)
);

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspaces_name_len CHECK (char_length(name) BETWEEN 1 AND 200)
);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_name_len CHECK (char_length(name) BETWEEN 1 AND 200)
);

CREATE TABLE IF NOT EXISTS agents (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name text NOT NULL,
  provider text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agents_name_len CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT agents_provider_len CHECK (char_length(provider) BETWEEN 1 AND 64)
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  external_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sessions_external_id_len CHECK (
    external_id IS NULL OR char_length(external_id) BETWEEN 1 AND 200
  )
);

CREATE TABLE IF NOT EXISTS source_objects (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL,
  media_type text NOT NULL,
  original_filename text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_objects_sha256_hex CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT source_objects_size_positive CHECK (size_bytes > 0),
  CONSTRAINT source_objects_media_type_len CHECK (
    char_length(media_type) BETWEEN 1 AND 160
  ),
  CONSTRAINT source_objects_filename_len CHECK (
    original_filename IS NULL OR char_length(original_filename) BETWEEN 1 AND 200
  ),
  CONSTRAINT source_objects_project_sha256_unique UNIQUE (project_id, sha256)
);

CREATE TABLE IF NOT EXISTS events (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  source_object_id uuid REFERENCES source_objects (id) ON DELETE CASCADE,
  kind text NOT NULL,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_kind_len CHECK (char_length(kind) BETWEEN 1 AND 64),
  CONSTRAINT events_position_positive CHECK (position > 0),
  CONSTRAINT events_session_position_unique UNIQUE (session_id, position)
);

CREATE TABLE IF NOT EXISTS ingestion_requests (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_sha256 text NOT NULL,
  status text NOT NULL,
  source_object_id uuid NOT NULL REFERENCES source_objects (id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ingestion_requests_key_len CHECK (
    char_length(idempotency_key) BETWEEN 1 AND 200
  ),
  CONSTRAINT ingestion_requests_request_sha CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ingestion_requests_status CHECK (status = 'queued'),
  CONSTRAINT ingestion_requests_project_key_unique UNIQUE (project_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id uuid PRIMARY KEY,
  ingestion_id uuid NOT NULL REFERENCES ingestion_requests (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbox_events_type_len CHECK (char_length(event_type) BETWEEN 1 AND 64),
  CONSTRAINT outbox_events_status CHECK (
    status IN ('pending', 'claimed', 'dispatched', 'dead')
  ),
  CONSTRAINT outbox_events_attempts_nonnegative CHECK (attempts >= 0)
);

CREATE INDEX IF NOT EXISTS workspaces_organization_id_idx
  ON workspaces (organization_id);
CREATE INDEX IF NOT EXISTS projects_workspace_id_idx ON projects (workspace_id);
CREATE INDEX IF NOT EXISTS agents_project_id_idx ON agents (project_id);
CREATE INDEX IF NOT EXISTS sessions_project_created_idx
  ON sessions (project_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS source_objects_project_created_idx
  ON source_objects (project_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS outbox_events_status_created_idx
  ON outbox_events (status, created_at);
