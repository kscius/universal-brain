import { DomainError } from "./errors.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseUuid(value: string): string {
  const id = value.toLowerCase();
  if (!UUID_PATTERN.test(id)) throw new DomainError("uuid_rejected");
  return id;
}

export function parseName(value: string): string {
  const name = value.normalize("NFKC").trim();
  if (name.length < 1 || name.length > 200)
    throw new DomainError("name_rejected");
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) throw new DomainError("name_rejected");
  }
  return name;
}

export function parseProvider(value: string): string {
  const provider = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(provider)) {
    throw new DomainError("provider_rejected");
  }
  return provider;
}

export function parseExternalId(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(value)) {
    throw new DomainError("external_id_rejected");
  }
  return value;
}

export function parseIdempotencyKey(value: string): string {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(value)) {
    throw new DomainError("idempotency_key_rejected");
  }
  return value;
}

export function parseMediaType(value: string): string {
  const mediaType = value.trim().toLowerCase();
  if (
    !/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(
      mediaType,
    )
  ) {
    throw new DomainError("media_type_rejected");
  }
  return mediaType;
}

export function parseFilename(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(value)) {
    throw new DomainError("filename_rejected");
  }
  return value;
}

export function parseLimit(value: string | undefined): number {
  if (value === undefined) return 20;
  if (!/^[0-9]+$/.test(value)) throw new DomainError("limit_rejected");
  const limit = Number(value);
  if (limit < 1 || limit > 100) throw new DomainError("limit_rejected");
  return limit;
}

export function encodeCursor(createdAt: string, id: string): string {
  parseUuid(id);
  if (Number.isNaN(Date.parse(createdAt)))
    throw new DomainError("cursor_rejected");
  return Buffer.from(`${createdAt}|${id.toLowerCase()}`, "utf8").toString(
    "base64url",
  );
}

export function decodeCursor(cursor: string): {
  readonly createdAt: string;
  readonly id: string;
} {
  if (cursor.length < 1 || cursor.length > 512) {
    throw new DomainError("cursor_rejected");
  }
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = text.lastIndexOf("|");
  if (separator <= 0) throw new DomainError("cursor_rejected");
  const createdAt = text.slice(0, separator);
  const id = text.slice(separator + 1);
  if (Number.isNaN(Date.parse(createdAt)))
    throw new DomainError("cursor_rejected");
  try {
    return { createdAt, id: parseUuid(id) };
  } catch (error) {
    if (error instanceof DomainError) throw new DomainError("cursor_rejected");
    throw error;
  }
}

export function parseCursor(
  value: string | undefined,
): { readonly createdAt: string; readonly id: string } | null {
  if (value === undefined || value === "") return null;
  return decodeCursor(value);
}
