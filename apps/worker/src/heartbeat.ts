import { readFile, unlink, writeFile } from "node:fs/promises";

export const HEARTBEAT_PATH = "/tmp/universal-brain-worker-heartbeat";
export const HEARTBEAT_FRESHNESS_FACTOR = 2;

export async function clearWorkerHeartbeat(): Promise<void> {
  await unlink(HEARTBEAT_PATH).catch(() => undefined);
}

export async function writeWorkerHeartbeat(now = Date.now()): Promise<void> {
  await writeFile(HEARTBEAT_PATH, `${now}\n`);
}

export async function readWorkerHeartbeat(): Promise<string> {
  return readFile(HEARTBEAT_PATH, "utf8");
}

export function isHeartbeatFresh(
  contents: string,
  intervalMs: number,
  now = Date.now(),
): boolean {
  const writtenAt = Number.parseInt(contents.trim(), 10);
  if (!Number.isFinite(writtenAt) || writtenAt <= 0) return false;
  const age = now - writtenAt;
  return age >= 0 && age <= intervalMs * HEARTBEAT_FRESHNESS_FACTOR;
}
