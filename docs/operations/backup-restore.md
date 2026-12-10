# Backup and restore

This slice writes a backup directory under `BACKUP_PATH`. The directory holds `manifest.json`, one JSONL file per table, and the object bytes referenced by `source_objects`. The manifest records the schema version, the object count, and each object's SHA-256. It does not contain a database URL, an API key, or a key hash.

`node packages/backup-engine/dist/cli.js backup` creates `backup-<UTC stamp>`. `node packages/backup-engine/dist/cli.js restore <id>` checks every object hash before it truncates data tables. A mismatch leaves the live database and the live object root unchanged. `schema_migrations` is compared and not truncated. An organization export cannot be restored as a full backup.

`BACKUP_RETENTION` (default 7) deletes older `backup-*` directories. It does not delete `exports/`, the object store, or database rows. Export directories stay until an operator removes them.

`POST /api/v1/organizations/:organizationId/exports` requires an admin key for that organization. The response is `{ exportId, tables, objectCount }`. The files stay on the server. Rows and objects that belong only to another organization are not included. `audit_events` is included in the backup and in the organization export.

`BACKUP_ENCRYPTION_KEY` is optional. When it is set to 32 bytes of standard base64, backup and export files are sealed with AES-256-GCM. `encryption.json` records only `{"v":1,"alg":"aes-256-gcm"}`. The key stays in the environment. Losing it makes those sealed backups unrestorable. A backup taken without the key stays plaintext and can still be restored after the key is set. A wrong key or a changed byte fails before the live tables are truncated. Compose passes the variable into the API process so organization exports use the same key. The host CLI reads it from the process environment. There is still no measured recovery-point or recovery-time objective. The status page is a separate deferred service.

A backup is still not a disaster-recovery claim until an operator restores it in the target environment. The automated test restores into the same database the suite is using.

Still open, and not claimed by this slice:

- Restore into a separate environment from the one that took the backup.
- A measured recovery-point or recovery-time objective.
