import type { ReadinessReport } from "@universal-brain/database";

export class DependenciesNotReadyError extends Error {
  constructor() {
    super("dependencies_not_ready");
    this.name = "DependenciesNotReadyError";
  }
}

export async function runWorker(options: {
  readonly check: () => Promise<ReadinessReport>;
  readonly intervalMs: number;
  readonly onDegraded: (report: ReadinessReport) => void;
  readonly onHeartbeat?: () => void | Promise<void>;
  readonly dispatch?: () => Promise<void>;
  readonly onDispatchError?: (error: unknown) => void;
  readonly signal: AbortSignal;
}): Promise<void> {
  const beat = async (): Promise<void> => {
    try {
      await options.onHeartbeat?.();
    } catch {
      // Healthcheck fails closed if the file is missing or stale.
    }
  };

  const first = await options.check();
  if (first.status !== "ready") {
    throw new DependenciesNotReadyError();
  }
  await beat();
  await runDispatch(options);
  if (options.signal.aborted) return;

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      void (async () => {
        await runDispatch(options);
        try {
          const report = await options.check();
          await beat();
          if (report.status !== "ready") options.onDegraded(report);
        } catch {
          await beat();
          options.onDegraded({
            status: "not_ready",
            checks: { postgres: "fail", pgvector: "fail", redis: "fail" },
          });
        }
      })();
    }, options.intervalMs);

    options.signal.addEventListener(
      "abort",
      () => {
        clearInterval(timer);
        resolve();
      },
      { once: true },
    );
  });
}

async function runDispatch(options: {
  readonly dispatch?: () => Promise<void>;
  readonly onDispatchError?: (error: unknown) => void;
}): Promise<void> {
  if (!options.dispatch) return;
  try {
    await options.dispatch();
  } catch (error) {
    options.onDispatchError?.(error);
  }
}
