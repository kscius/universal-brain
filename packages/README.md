# Packages

M0 installs two packages: `config` (environment parsing) and `database` (PostgreSQL, Redis connectivity, migrations). The other directories are reserved module names and do not have `package.json` files yet.

Keep package boundaries purposeful. Split a module only when ownership and dependency boundaries are clear.

Suggested logical modules:
- domain
- application
- contracts
- database
- raw-storage
- ingestion-engine
- conversation-engine
- project-indexer
- memory-engine
- retrieval-engine
- intelligence-engine
- identity / authorization
- providers / integrations
- backup-engine
- observability
