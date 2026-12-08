# PostgreSQL initialization

Place minimal database bootstrap scripts here only when necessary. Application schema must be managed through versioned migrations, not ad hoc init scripts. Ensure pgvector extension creation is included in migrations and tested.