export interface ProviderCapability {
  readonly id: string;
  readonly supported: boolean;
  readonly liveEventStream: "client-push" | "none";
  readonly historicalImport: boolean;
  readonly attachments: boolean;
  readonly fileChanges: boolean;
  readonly gap: string;
}

export const PROVIDER_CAPABILITIES: readonly ProviderCapability[] = [
  {
    id: "generic-rest",
    supported: true,
    liveEventStream: "client-push",
    historicalImport: false,
    attachments: true,
    fileChanges: true,
    gap: "The client must send each event. This build does not open a provider stream.",
  },
  {
    id: "jsonl-file",
    supported: true,
    liveEventStream: "none",
    historicalImport: true,
    attachments: true,
    fileChanges: false,
    gap: "One JSON object per line with sessionId, idempotencyKey, mediaType, and contentBase64.",
  },
  {
    id: "claude-code",
    supported: false,
    liveEventStream: "none",
    historicalImport: false,
    attachments: false,
    fileChanges: false,
    gap: "No verified Claude Code export interface is implemented.",
  },
  {
    id: "cursor",
    supported: false,
    liveEventStream: "none",
    historicalImport: false,
    attachments: false,
    fileChanges: false,
    gap: "No verified Cursor history interface is implemented.",
  },
  {
    id: "codex",
    supported: false,
    liveEventStream: "none",
    historicalImport: false,
    attachments: false,
    fileChanges: false,
    gap: "No verified Codex export interface is implemented.",
  },
  {
    id: "hermes",
    supported: false,
    liveEventStream: "none",
    historicalImport: false,
    attachments: false,
    fileChanges: false,
    gap: "No verified Hermes interface is implemented.",
  },
];
