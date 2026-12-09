# Backup and restore

This slice writes a backup directory under `BACKUP_PATH`. The directory holds `manifest.json`, one JSONL file per table, and the object bytes referenced by `source_objects`. The manifest records the schema version, the object count, and each object's SHA-256. It does not contain a database URL, an API key, or a key hash.

`node packages/backup-engine/dist/cli.js backup` creates `backup-<UTC stamp>`. `node packages/backup-engine/dist/cli.js restore <id>` checks every object hash before it truncates data tables. A mismatch leaves the live database and the live object root unchanged. `schema_migrations` is compared and not truncated. An organization export cannot be restored as a full backup.

`BACKUP_RETENTION` (default 7) deletes older `backup-*` directories. It does not delete `exports/`, the object store, or database rows. Export directories stay until an operator removes them.

`POST /api/v1/organizations/:organizationId/exports` requires an admin key for that organization. The response is `{ exportId, tables, objectCount }`. The files stay on the server. Rows and objects that belong only to another organization are not included. `audit_events` is included in the backup and in the organization export.

Not in this slice: backup encryption, and a measured recovery-point or recovery-time objective. The status page is a separate deferred service.

A backup is still not a disaster-recovery claim until an operator restores it in the target environment. The automated test restores into the same database the suite is using.

Still open, and not claimed by this slice:

- Backup encryption.
- Restore into a separate environment from the one that took the backup.
- A measured recovery-point or recovery-time objective.
