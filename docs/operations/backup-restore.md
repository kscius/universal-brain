# Backup and restore requirements

A backup must coordinate database metadata with object data. A database dump without source objects is incomplete; an object archive without its metadata is not directly usable.

Implementation requirements:
1. Consistent PostgreSQL backup.
2. Object-store backup with SHA-256 verification.
3. Backup manifest containing software/schema version and object counts/checksums.
4. Retention policy and encryption option.
5. Restore into an isolated environment.
6. Referential-integrity and object checksum verification.
7. Documented recovery point and recovery time objectives.
8. Automated restore test in CI or scheduled operations.

Never claim disaster recovery is implemented until a restore has been successfully tested.
