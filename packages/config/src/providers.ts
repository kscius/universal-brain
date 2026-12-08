export const LLM_PROVIDERS = [
  {
    id: "anthropic",
    env: "ANTHROPIC_API_KEY",
    product: "Claude / Claude Code",
  },
  {
    id: "openai",
    env: "OPENAI_API_KEY",
    product: "OpenAI",
  },
  {
    id: "cursor",
    env: "CURSOR_API_KEY",
    product: "Cursor",
  },
] as const;

export type LlmProviderId = (typeof LLM_PROVIDERS)[number]["id"];

export interface LlmProviderStatus {
  readonly id: LlmProviderId;
  readonly product: string;
  readonly configured: boolean;
}
