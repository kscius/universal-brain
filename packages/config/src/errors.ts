export class ConfigError extends Error {
  readonly fields: readonly string[];

  constructor(fields: readonly string[], message: string) {
    super(message);
    this.name = "ConfigError";
    this.fields = fields;
  }
}

export function redactSecrets(
  text: string,
  secrets: readonly string[],
): string {
  const unique = [
    ...new Set(secrets.filter((secret) => secret.length >= 4)),
  ].sort((left, right) => right.length - left.length);
  let redacted = text;
  for (const secret of unique) {
    redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}

export function publicErrorText(
  error: unknown,
  secrets: readonly string[],
): string {
  const message = error instanceof Error ? error.message : "unknown_error";
  return redactSecrets(message, secrets);
}
