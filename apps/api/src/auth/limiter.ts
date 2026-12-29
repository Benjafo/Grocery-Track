export interface AttemptLimiter {
  /** Records an attempt for `key`. Returns false when the key is over its limit. */
  allow(key: string): boolean;
  /** Forgets the attempts for `key`, e.g. after a successful sign-in. */
  reset(key: string): void;
}

/**
 * Allows at most `max` attempts per key in any `windowMs` period. Held in memory,
 * which is enough for a single API process. Milestone M8 adds limits on every route.
 */
export function createAttemptLimiter(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
): AttemptLimiter {
  const attempts = new Map<string, number[]>();
  let callsSincePrune = 0;

  function prune(current: number) {
    for (const [key, times] of attempts) {
      if (times.every((time) => current - time >= windowMs)) attempts.delete(key);
    }
  }

  return {
    allow(key) {
      const current = now();
      if (++callsSincePrune >= 1000) {
        callsSincePrune = 0;
        prune(current);
      }
      const recent = (attempts.get(key) ?? []).filter((time) => current - time < windowMs);
      if (recent.length >= max) {
        attempts.set(key, recent);
        return false;
      }
      recent.push(current);
      attempts.set(key, recent);
      return true;
    },
    reset(key) {
      attempts.delete(key);
    },
  };
}
