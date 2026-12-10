# Initial threat model

## Assets
- Original conversation and project data.
- Derived knowledge, embeddings, and graph relationships.
- API keys and provider credentials.
- Tenant boundaries and audit history.
- Backup archives.

## Threats
- Cross-tenant data access.
- Leaked or over-scoped API keys.
- Prompt injection embedded in imported content.
- Secret ingestion and accidental forwarding to external LLMs.
- Path traversal or unauthorized filesystem scanning.
- Malicious or oversized uploads.
- Compromised dependencies or container images.
- Backup theft or incomplete restore.

## Required controls
- Hashed API keys, least-privilege scopes, revocation, rotation.
- Authorization checks on every read/write and object fetch.
- Strict tenant/project scoping in queries.
- Treat source text as untrusted data, never executable instructions.
- Secret scanning/redaction before external model calls.
- Explicit project root allowlist and read-only mounts.
- Upload size/type limits and safe path handling.
- Non-root containers, no privileged mode, internal database network.
- Audit access to sensitive source and administrative actions.
- Encrypted backup option and documented key management.

This slice implements hashed keys, scopes, revocation, rotation, and audit of admin actions, HTTP transcript reads, MCP `get_session_transcript`, and raw object byte reads (`source.read`). No new role names. Backup encryption is opt-in: set `BACKUP_ENCRYPTION_KEY` to 32 bytes of standard base64. Unset leaves backups plaintext. The key is not stored in the backup.

This is an initial baseline, not a completed security audit.
