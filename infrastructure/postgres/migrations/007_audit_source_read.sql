-- Allow audit of raw object byte reads. Idempotent replacement of the action check.

ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_known;

ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_known CHECK (
  action IN (
    'key.created',
    'key.revoked',
    'key.rotated',
    'organization.bootstrapped',
    'organization.exported',
    'transcript.read',
    'source.read'
  )
);
