/**
 * Collapse overlapping calls into the promise already running.
 * A double tap on Send awaits the first transfer instead of starting a second.
 */
export function createSingleFlight() {
  let current: Promise<unknown> | null = null;

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      if (current) return current as Promise<T>;
      const pending = Promise.resolve()
        .then(task)
        .finally(() => {
          if (current === pending) current = null;
        });
      current = pending;
      return pending;
    },
    get inFlight(): boolean {
      return current !== null;
    },
  };
}
