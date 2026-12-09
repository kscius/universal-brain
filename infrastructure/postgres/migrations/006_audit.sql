-- Append-only organization audit. actor_key_id has no foreign key.

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  actor_key_id uuid,
  action text NOT NULL,
  target_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_action_known CHECK (
    action IN (
      'key.created',
      'key.revoked',
      'key.rotated',
      'organization.bootstrapped',
      'organization.exported',
      'transcript.read'
    )
  )
);

CREATE INDEX IF NOT EXISTS audit_events_org_created_idx
  ON audit_events (organization_id, created_at DESC, id DESC);
