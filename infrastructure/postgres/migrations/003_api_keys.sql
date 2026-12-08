-- Hashed tenant keys. The plaintext secret is never stored.

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text NOT NULL,
  scopes text[] NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_keys_name_len CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT api_keys_hash_hex CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT api_keys_scopes_known CHECK (
    cardinality(scopes) > 0
    AND scopes <@ ARRAY['admin', 'ingest', 'read']::text[]
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS api_keys_hash_unique ON api_keys (key_hash);
CREATE INDEX IF NOT EXISTS api_keys_organization_id_idx ON api_keys (organization_id);
