import {
  UPSTREAM_CONCURRENCY,
  UPSTREAM_TIMEOUT_MS,
  USER_AGENT,
} from "./constants";

export class UpstreamError extends Error {
  readonly status: number | null;
  readonly url: string;

  constructor(message: string, status: number | null, url: string) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
    this.url = url;
  }
}

export interface UpstreamResponse {
  status: number;
  body: string;
  headers: Headers;
  url: string;
}

export type UpstreamFetcher = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<UpstreamResponse>;

interface CacheEntry {
  expires: number;
  body: string;
}

class Gate {
  private active = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<void> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
  }

  release(): void {
    this.active -= 1;
    this.waiters.shift()?.();
  }
}

const defaultFetcher: UpstreamFetcher = async (url, init) => {
  const response = await fetch(url, {
    method: "GET",
    redirect: "follow",
    headers: init.headers,
    signal: init.signal,
  });
  return {
    status: response.status,
    body: await response.text(),
    headers: response.headers,
    url: response.url,
  };
};

/**
 * Cached, concurrency-limited GETs against TreatmentsWise.
 * Successful responses are reused until their TTL. 429 and 503 are retried once.
 */
export class Upstream {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly gate: Gate;
  private readonly fetcher: UpstreamFetcher;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options?: {
    fetcher?: UpstreamFetcher;
    timeoutMs?: number;
    concurrency?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  }) {
    this.fetcher = options?.fetcher ?? defaultFetcher;
    this.timeoutMs = options?.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
    this.gate = new Gate(options?.concurrency ?? UPSTREAM_CONCURRENCY);
    this.now = options?.now ?? Date.now;
    this.sleep = options?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getText(url: string, ttlMs: number): Promise<string> {
    const hit = this.cache.get(url);
    if (hit && hit.expires > this.now()) return hit.body;
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const request = this.load(url, ttlMs).finally(() => this.inflight.delete(url));
    this.inflight.set(url, request);
    return request;
  }

  private async load(url: string, ttlMs: number): Promise<string> {
    await this.gate.acquire();
    try {
      const response = await this.fetchWithRetry(url);
      if (response.status < 200 || response.status >= 300) {
        throw new UpstreamError(
          `TreatmentsWise returned HTTP ${response.status} for ${new URL(url).pathname}`,
          response.status,
          url,
        );
      }
      let finalHost = "";
      try {
        finalHost = new URL(response.url).hostname;
      } catch {
        finalHost = "";
      }
      if (finalHost && finalHost !== "treatmentswise.com" && finalHost !== "www.treatmentswise.com") {
        throw new UpstreamError(
          "TreatmentsWise redirected the request off its own site.",
          response.status,
          url,
        );
      }
      if (!response.body.trim()) {
        throw new UpstreamError("TreatmentsWise returned an empty response.", response.status, url);
      }
      this.cache.set(url, { body: response.body, expires: this.now() + ttlMs });
      return response.body;
    } finally {
      this.gate.release();
    }
  }

  private async fetchWithRetry(url: string): Promise<UpstreamResponse> {
    const first = await this.fetchOnce(url);
    if (first.status !== 429 && first.status !== 503) return first;
    const retryAfter = Number(first.headers.get("retry-after"));
    const wait = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter, 0) * 1000, 2_000) : 500;
    await this.sleep(wait);
    return this.fetchOnce(url);
  }

  private async fetchOnce(url: string): Promise<UpstreamResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetcher(url, {
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent": USER_AGENT,
        },
      });
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new UpstreamError(
          `TreatmentsWise did not respond within ${this.timeoutMs / 1000} seconds.`,
          null,
          url,
        );
      }
      throw new UpstreamError("Could not reach TreatmentsWise.", null, url);
    } finally {
      clearTimeout(timer);
    }
  }
}
