import { DomainError } from "./errors.js";

const MAX_LINES = 100;

export interface JsonlEvent {
  readonly sessionId: string;
  readonly idempotencyKey: string;
  readonly mediaType: string;
  readonly contentBase64: string;
  readonly filename: string | null;
}

export function parseJsonlEvents(document: string): JsonlEvent[] {
  const lines = document
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) throw new DomainError("jsonl_empty");
  if (lines.length > MAX_LINES) throw new DomainError("jsonl_too_large");
  return lines.map(parseLine);
}

function parseLine(line: string): JsonlEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new DomainError("jsonl_rejected");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError("jsonl_rejected");
  }
  const row = value as Record<string, unknown>;
  const filename = row.filename;
  return {
    sessionId: requiredString(row.sessionId),
    idempotencyKey: requiredString(row.idempotencyKey),
    mediaType: requiredString(row.mediaType),
    contentBase64: requiredString(row.contentBase64),
    filename: typeof filename === "string" ? filename : null,
  };
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new DomainError("jsonl_rejected");
  }
  return value;
}
