/**
 * Poll pending money until the state is final, then stop.
 * Backoff: 1s → 2s → 4s → 8s (cap). Never leave a spinner with no next step.
 */

export const FINAL_STATUSES = [
  "completed",
  "failed",
  "expired",
  "reversed",
  "cancelled",
] as const;

export type FinalStatus = (typeof FINAL_STATUSES)[number];

export function isFinalStatus(status: string): boolean {
  return (FINAL_STATUSES as readonly string[]).includes(status);
}

/** attempt is 0-based. Cap at 8 seconds. */
export function nextPollDelayMs(attempt: number): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(1000 * 2 ** n, 8000);
}

export type PollOptions<T> = {
  fetch: () => Promise<T>;
  getStatus: (value: T) => string;
  onUpdate: (value: T) => void;
  /** Called once when status is final. */
  onFinal?: (value: T) => void;
  signal?: AbortSignal;
  /** Start delay index (default 0). */
  startAttempt?: number;
};

/**
 * Polls until final, aborted, or a throw. Returns the last value when final.
 * Non-final throws bubble to the caller.
 */
export async function pollUntilFinal<T>(options: PollOptions<T>): Promise<T> {
  let attempt = options.startAttempt ?? 0;
  let latest = await options.fetch();
  options.onUpdate(latest);

  while (!isFinalStatus(options.getStatus(latest))) {
    if (options.signal?.aborted) {
      throw new DOMException("Polling aborted", "AbortError");
    }
    const wait = nextPollDelayMs(attempt);
    attempt += 1;
    await sleep(wait, options.signal);
    latest = await options.fetch();
    options.onUpdate(latest);
  }

  options.onFinal?.(latest);
  return latest;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Polling aborted", "AbortError"));
      return;
    }
    const id = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      globalThis.clearTimeout(id);
      reject(new DOMException("Polling aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
