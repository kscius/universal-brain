import { apiUrl } from "./origin.js";
import type {
  CapabilityView,
  Check,
  PageModel,
  ProviderFlag,
  ReadyView,
  ServiceView,
} from "./page.js";

export const BODY_CAP = 65_536;
export const TIMEOUT_MS = 3_000;

interface ReadResult {
  readonly status: number;
  readonly body: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function limitedString(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    return null;
  }
  return value;
}

function check(value: unknown): Check | null {
  return value === "ok" || value === "fail" ? value : null;
}

export function parseReady(body: unknown): ReadyView | null {
  if (!isRecord(body) || !isRecord(body.checks)) return null;
  if (body.status !== "ready" && body.status !== "not_ready") return null;
  const postgres = check(body.checks.postgres);
  const pgvector = check(body.checks.pgvector);
  const redis = check(body.checks.redis);
  if (!postgres || !pgvector || !redis) return null;
  return { status: body.status, postgres, pgvector, redis };
}

export function parseService(body: unknown): ServiceView | null {
  if (!isRecord(body) || !Array.isArray(body.llmProviders)) return null;
  const name = limitedString(body.name, 80);
  const version = limitedString(body.version, 40);
  const milestone = limitedString(body.milestone, 40);
  if (!name || !version || !milestone) return null;
  const providers: ProviderFlag[] = [];
  for (const entry of body.llmProviders) {
    if (!isRecord(entry) || typeof entry.configured !== "boolean") return null;
    const id = limitedString(entry.id, 40);
    const product = limitedString(entry.product, 80);
    if (!id || !product) return null;
    providers.push({ id, product, configured: entry.configured });
  }
  return { name, version, milestone, providers };
}

export function parseCapabilities(
  body: unknown,
): readonly CapabilityView[] | null {
  if (!isRecord(body) || !Array.isArray(body.providers)) return null;
  const rows: CapabilityView[] = [];
  for (const entry of body.providers) {
    if (!isRecord(entry)) return null;
    if (
      typeof entry.supported !== "boolean" ||
      typeof entry.historicalImport !== "boolean" ||
      typeof entry.attachments !== "boolean" ||
      typeof entry.fileChanges !== "boolean"
    ) {
      return null;
    }
    const id = limitedString(entry.id, 40);
    const liveEventStream = limitedString(entry.liveEventStream, 40);
    const gap = limitedString(entry.gap, 400);
    if (!id || !liveEventStream || !gap) return null;
    rows.push({
      id,
      supported: entry.supported,
      liveEventStream,
      historicalImport: entry.historicalImport,
      attachments: entry.attachments,
      fileChanges: entry.fileChanges,
      gap,
    });
  }
  return rows;
}

export async function readCapped(
  response: Response,
  cap: number = BODY_CAP,
): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > cap) return null;
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const step = await reader.read();
    if (step.done) break;
    if (!step.value) continue;
    total += step.value.byteLength;
    if (total > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(step.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function readJson(
  fetchImpl: typeof fetch,
  url: URL,
): Promise<ReadResult | null> {
  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await readCapped(response);
    if (text === null) return null;
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return null;
  }
}

export async function loadPage(
  origin: URL,
  fetchImpl: typeof fetch = fetch,
): Promise<PageModel> {
  const live = await readJson(fetchImpl, apiUrl(origin, "/health/live"));
  if (
    !live ||
    live.status !== 200 ||
    !isRecord(live.body) ||
    live.body.status !== "live"
  ) {
    return { kind: "unreachable" };
  }
  const ready = await readJson(fetchImpl, apiUrl(origin, "/health/ready"));
  const service = await readJson(fetchImpl, apiUrl(origin, "/api/v1"));
  const providers = await readJson(
    fetchImpl,
    apiUrl(origin, "/api/v1/providers"),
  );
  const readyView =
    ready && (ready.status === 200 || ready.status === 503)
      ? parseReady(ready.body)
      : null;
  const serviceView =
    service && service.status === 200 ? parseService(service.body) : null;
  const capabilityView =
    providers && providers.status === 200
      ? parseCapabilities(providers.body)
      : null;
  return {
    kind: "status",
    live: true,
    ready: readyView,
    service: serviceView,
    capabilities: capabilityView,
  };
}
