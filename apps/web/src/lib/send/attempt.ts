/**
 * One Idempotency-Key per attempt, not per click.
 *
 * An attempt is recipient + amount + fee + note. The PIN is not part of the
 * fingerprint: a wrong PIN changes the body, so the caller rotates the key
 * before the next try. A second tap of Send reads the key already stored.
 */

const STORAGE_KEY = "twofold.send.attempt.v1";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AttemptFingerprint = {
  recipient: string;
  amountMinor: number;
  feeMinor: number;
  note: string;
};

export type AttemptStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

export function memoryAttemptStore(initial: Record<string, string> = {}): AttemptStore {
  const data = { ...initial };
  return {
    get: (key) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null),
    set: (key, value) => {
      data[key] = value;
    },
    remove: (key) => {
      delete data[key];
    },
  };
}

export function browserAttemptStore(): AttemptStore {
  return {
    get(key) {
      if (typeof window === "undefined") return null;
      return window.sessionStorage.getItem(key);
    },
    set(key, value) {
      window.sessionStorage.setItem(key, value);
    },
    remove(key) {
      window.sessionStorage.removeItem(key);
    },
  };
}

export function fingerprintOf(fp: AttemptFingerprint): string {
  return JSON.stringify([fp.recipient.trim(), fp.amountMinor, fp.feeMinor, fp.note]);
}

export function isUuidV4(value: string): boolean {
  return UUID_V4.test(value);
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

type Saved = { fingerprint: string; key: string };

function readSavedAt(store: AttemptStore, storageKey: string): Saved | null {
  const raw = store.get(storageKey);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const fingerprint = (parsed as { fingerprint?: unknown }).fingerprint;
    const key = (parsed as { key?: unknown }).key;
    if (typeof fingerprint !== "string" || typeof key !== "string" || !isUuidV4(key)) {
      return null;
    }
    return { fingerprint, key };
  } catch {
    return null;
  }
}

export function createAttemptSession(
  store: AttemptStore,
  newId: () => string,
  storageKey: string = STORAGE_KEY,
) {
  function ensure(fp: AttemptFingerprint): string {
    const fingerprint = fingerprintOf(fp);
    const saved = readSavedAt(store, storageKey);
    if (saved && saved.fingerprint === fingerprint) return saved.key;
    const key = newId();
    if (!isUuidV4(key)) {
      throw new Error("Idempotency key must be a UUID v4.");
    }
    store.set(storageKey, JSON.stringify({ fingerprint, key } satisfies Saved));
    return key;
  }

  return {
    ensure,
    /** Drop the stored key. The next ensure mints a new attempt. */
    rotate(fp: AttemptFingerprint): string {
      store.remove(storageKey);
      return ensure(fp);
    },
    clear(): void {
      store.remove(storageKey);
    },
  };
}
