import type { CanonicalStore, ClaimedOutbox } from "@universal-brain/domain";

export const OUTBOX_ATTEMPT_LIMIT = 5;

export interface DispatchCounts {
  readonly dispatched: number;
  readonly released: number;
  readonly dead: number;
}

export async function dispatchOutbox(
  store: Pick<
    CanonicalStore,
    | "claimOutbox"
    | "markOutboxDispatched"
    | "markOutboxPending"
    | "markOutboxDead"
  >,
  publish: (message: ClaimedOutbox) => Promise<void>,
  limit: number,
): Promise<DispatchCounts> {
  const claimed = await store.claimOutbox(limit);
  let dispatched = 0;
  let released = 0;
  let dead = 0;
  for (const message of claimed) {
    try {
      await publish(message);
      await store.markOutboxDispatched(message.id);
      dispatched += 1;
    } catch {
      if (message.attempts >= OUTBOX_ATTEMPT_LIMIT) {
        await store.markOutboxDead(message.id);
        dead += 1;
      } else {
        await store.markOutboxPending(message.id);
        released += 1;
      }
    }
  }
  return { dispatched, released, dead };
}
