import type { ClaimedOutbox } from "@universal-brain/domain";
import type { RedisClient } from "./redis.js";

export const OUTBOX_LIST_KEY = "ub:m1:outbox";

// ponytail: Redis list is the dispatch transport. Upgrade to BullMQ when a
// consumer needs delayed jobs. The outbox row stays the recovery authority.
export async function publishOutboxMessage(
  redis: RedisClient,
  message: ClaimedOutbox,
): Promise<void> {
  if (redis.status === "wait" || redis.status === "end") {
    await redis.connect();
  }
  if (message.payload.kind !== "ingestion") {
    throw new Error("scan_outbox_is_not_published_to_redis");
  }
  const body = JSON.stringify({
    id: message.id,
    type: message.type,
    payload: {
      ingestionId: message.payload.ingestionId,
      projectId: message.payload.projectId,
      sourceObjectId: message.payload.sourceObjectId,
      sha256: message.payload.sha256,
      eventId: message.payload.eventId,
    },
  });
  await redis.lpush(OUTBOX_LIST_KEY, body);
}
