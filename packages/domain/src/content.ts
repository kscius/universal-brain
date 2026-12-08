import { createHash } from "node:crypto";
import { DomainError } from "./errors.js";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function objectRelativePath(sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new DomainError("sha256_rejected");
  return `${sha256.slice(0, 2)}/${sha256}`;
}

export function decodeBase64Content(
  value: string,
  maxBytes: number,
): Uint8Array {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new DomainError("content_too_large");
  }
  const maxChars = Math.ceil(maxBytes / 3) * 4;
  if (value.length > maxChars) throw new DomainError("content_too_large");
  if (value.length === 0 || value.length % 4 !== 0) {
    throw new DomainError("content_invalid");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new DomainError("content_invalid");
  }
  const bytes = new Uint8Array(Buffer.from(value, "base64"));
  if (bytes.byteLength === 0) throw new DomainError("content_empty");
  if (bytes.byteLength > maxBytes) throw new DomainError("content_too_large");
  return bytes;
}

export function requestSha256(parts: {
  readonly sessionId: string;
  readonly mediaType: string;
  readonly filename: string | null;
  readonly contentSha256: string;
}): string {
  return sha256Hex(
    Buffer.from(
      `${parts.sessionId}\n${parts.mediaType}\n${parts.filename ?? ""}\n${parts.contentSha256}`,
      "utf8",
    ),
  );
}
