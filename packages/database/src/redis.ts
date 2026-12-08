import { Redis, type RedisOptions } from "ioredis";

export type RedisClient = Redis;

export function createRedis(
  redisUrl: string,
  mode: "service" | "probe",
): RedisClient {
  const url = new URL(redisUrl);
  const port = url.port === "" ? 6379 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("redis_url_port_invalid");
  }

  const options = {
    host: url.hostname,
    port,
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy:
      mode === "probe"
        ? () => null
        : (times: number) => (times > 8 ? null : Math.min(times * 250, 2_000)),
    ...(url.username !== ""
      ? { username: decodeURIComponent(url.username) }
      : {}),
    ...(url.password !== ""
      ? { password: decodeURIComponent(url.password) }
      : {}),
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
  } satisfies RedisOptions;

  // ioredis optional fields include `| undefined`, which exactOptionalPropertyTypes rejects on the constructor.
  const redis = new Redis(options as never);
  redis.on("error", () => {
    // Keep the listener so ioredis does not print the raw error.
  });
  return redis;
}
