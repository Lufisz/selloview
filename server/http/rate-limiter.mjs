// In-memory fixed-window limiter; a restart clears the counters.
// ceiling: counters live in one process, upgrade: a shared store before running a second instance

/** `maxKeys` bounds memory: when it is full, new keys are refused. */
export function createRateLimiter({ limit, windowMs, maxKeys = 10_000 }) {
  const windows = new Map();

  function currentWindow(key, nowMs) {
    const existing = windows.get(key);
    if (existing && existing.endsAt > nowMs) return existing;
    return null;
  }

  function dropExpiredWindows(nowMs) {
    for (const [key, window] of windows) {
      if (window.endsAt <= nowMs) windows.delete(key);
    }
  }

  function describe(window, nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((window.endsAt - nowMs) / 1000));
    return { allowed: window.count < limit, retryAfterSeconds };
  }

  return {
    /** Counts one event for `key`. */
    consume(key) {
      const nowMs = Date.now();
      let window = currentWindow(key, nowMs);
      if (!window) {
        if (windows.size >= maxKeys) dropExpiredWindows(nowMs);
        if (windows.size >= maxKeys) return { allowed: false, retryAfterSeconds: 1 };
        window = { count: 0, endsAt: nowMs + windowMs };
        windows.set(key, window);
      }
      const result = describe(window, nowMs);
      if (result.allowed) window.count += 1;
      return result;
    },
    /** Reports whether `key` is over its limit without counting. */
    peek(key) {
      const nowMs = Date.now();
      const window = currentWindow(key, nowMs);
      return window ? describe(window, nowMs) : { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
