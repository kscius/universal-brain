import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "./errors.js";

export const API_SCOPES = ["admin", "ingest", "read"] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const AUDIT_ACTIONS = [
  "key.created",
  "key.revoked",
  "key.rotated",
  "organization.bootstrapped",
  "organization.exported",
  "transcript.read",
  "source.read",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value);
}

const API_KEY_PATTERN = /^ub_[A-Za-z0-9_-]{43}$/;

export function generateApiKey(): {
  readonly secret: string;
  readonly keyHash: string;
} {
  const secret = `ub_${randomBytes(32).toString("base64url")}`;
  return { secret, keyHash: hashApiKey(secret) };
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function parseApiKeyHeader(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return API_KEY_PATTERN.test(token) ? token : null;
}

export function secretMatches(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export function parseScopes(values: readonly string[]): ApiScope[] {
  const scopes: ApiScope[] = [];
  for (const value of values) {
    if (!isApiScope(value)) throw new DomainError("scope_rejected");
    if (!scopes.includes(value)) scopes.push(value);
  }
  if (scopes.length === 0) throw new DomainError("scope_rejected");
  return scopes;
}

export function scopesAllow(
  scopes: readonly ApiScope[],
  required: ApiScope,
): boolean {
  if (scopes.includes("admin")) return true;
  return scopes.includes(required);
}

export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value);
}
