-- Project roots, scan runs, and incremental snapshots. Idempotent: the runner records a checksum of this file.

CREATE TABLE IF NOT EXISTS project_roots (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL UNIQUE REFERENCES projects (id) ON DELETE CASCADE,
  root_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_roots_path_len CHECK (char_length(root_path) BETWEEN 1 AND 1024)
);

CREATE TABLE IF NOT EXISTS scan_runs (
  id uuid PRIMARY KEY,
  project_root_id uuid NOT NULL REFERENCES project_roots (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  status text NOT NULL,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT scan_runs_status CHECK (
    status IN ('pending', 'running', 'succeeded', 'failed')
  ),
  CONSTRAINT scan_runs_error_len CHECK (
    error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 64
  )
);

CREATE TABLE IF NOT EXISTS project_snapshots (
  id uuid PRIMARY KEY,
  scan_run_id uuid NOT NULL UNIQUE REFERENCES scan_runs (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  git_commit text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_snapshots_git_len CHECK (
    git_commit IS NULL OR git_commit ~ '^[0-9a-f]{40}$'
  )
);

CREATE TABLE IF NOT EXISTS snapshot_entries (
  snapshot_id uuid NOT NULL REFERENCES project_snapshots (id) ON DELETE CASCADE,
  relative_path text NOT NULL,
  sha256 text,
  size_bytes bigint,
  disposition text NOT NULL,
  source_object_id uuid REFERENCES source_objects (id),
  PRIMARY KEY (snapshot_id, relative_path),
  CONSTRAINT snapshot_entries_path_len CHECK (
    char_length(relative_path) BETWEEN 1 AND 512
  ),
  CONSTRAINT snapshot_entries_disposition CHECK (
    disposition IN (
      'stored',
      'unchanged',
      'skipped_secret',
      'skipped_oversize',
      'skipped_binary'
    )
  ),
  CONSTRAINT snapshot_entries_sha CHECK (
    sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT snapshot_entries_size CHECK (
    size_bytes IS NULL OR size_bytes >= 0
  )
);

CREATE INDEX IF NOT EXISTS scan_runs_project_created_idx
  ON scan_runs (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS project_snapshots_project_created_idx
  ON project_snapshots (project_id, created_at DESC, id DESC);

ALTER TABLE outbox_events ALTER COLUMN ingestion_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'outbox_events_subject'
  ) THEN
    ALTER TABLE outbox_events
      ADD CONSTRAINT outbox_events_subject CHECK (
        ingestion_id IS NOT NULL OR event_type = 'project.scan'
      );
  END IF;
END $$;
