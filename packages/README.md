# Packages

Installed packages: `config`, `domain`, `database`, `raw-storage`, `ingestion-engine`, `backup-engine`, and `sdk`. `apps/dashboard` is an application package with no runtime dependencies. The other directories under `packages/` are reserved module names and do not have `package.json` files yet. `retrieval-engine` stays reserved until hybrid search exists.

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
