import { createHash } from "node:crypto";

export const API_RATE_LIMIT_PER_MINUTE = 120;
export const API_RATE_WINDOW_MS = 60_000;
const MAX_KEYS = 5_000;

export interface RateDecision {
  limited: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Best-effort fixed-window limiter that lives in one function instance's memory.
 * It stops a tight loop hitting one warm instance. It is NOT a global limit: other instances,
 * cold starts and CDN-cached responses are not counted. Keys are one-way hashes kept only in memory.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit = API_RATE_LIMIT_PER_MINUTE,
    private readonly windowMs = API_RATE_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  check(key: string): RateDecision {
    const time = this.now();
    let entry = this.windows.get(key);
    if (!entry || time - entry.start >= this.windowMs) {
      if (this.windows.size >= MAX_KEYS) this.prune(time);
      entry = { start: time, count: 0 };
      this.windows.set(key, entry);
    }
    entry.count += 1;
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.start + this.windowMs - time) / 1000));
    return {
      limited: entry.count > this.limit,
      limit: this.limit,
      remaining: Math.max(0, this.limit - entry.count),
      retryAfterSeconds,
    };
  }

  private prune(time: number): void {
    for (const [key, entry] of this.windows) {
      if (time - entry.start >= this.windowMs) this.windows.delete(key);
    }
    if (this.windows.size >= MAX_KEYS) this.windows.clear();
  }
}

/** One-way hash of the caller address, used only as an in-memory bucket key. Never logged or returned. */
export function clientKey(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const raw = forwarded || headers.get("x-real-ip") || "anonymous";
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}
