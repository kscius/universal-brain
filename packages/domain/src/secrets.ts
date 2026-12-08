import { DomainError } from "./errors.js";

const SECRET_SOURCES = [
  "-----BEGIN [A-Z ]*PRIVATE KEY-----",
  "\\bAKIA[0-9A-Z]{16}\\b",
  "\\b(?:api[_-]?key|secret|token|password)\\b\\s*[:=]\\s*\\S{8,}",
  "\\bBearer\\s+[A-Za-z0-9._\\-]{20,}",
] as const;

export function assertNoSecret(bytes: Uint8Array): void {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  for (const source of SECRET_SOURCES) {
    if (new RegExp(source, "i").test(text)) {
      throw new DomainError("secret_rejected");
    }
  }
}
