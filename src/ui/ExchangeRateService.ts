import { requestUrl } from "obsidian";

export interface ExchangeRateCache {
  /** Units of each uppercase currency code per 1 USD. Always includes USD: 1. */
  rates: Record<string, number>;
  /** Epoch milliseconds when rates were fetched. */
  fetchedAt: number;
  /** Short identifier of the API source that supplied these rates. */
  source: string;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_COOLDOWN_MS = 60 * 1000;

const PRIMARY_URL =
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json";
const FALLBACK_URL = "https://api.frankfurter.dev/v1/latest?base=USD";

/**
 * Offline-first, on-demand currency exchange rate service for =FX(from, to, [amount]).
 * Uses Obsidian's requestUrl() (never fetch), never makes unsolicited requests at startup,
 * and caches the USD-based cross-rate table locally in plugin settings for offline use.
 */
export class ExchangeRateService {
  private inFlight: Promise<boolean> | null = null;
  private lastFailedAt = 0;
  private listeners = new Set<() => void>();

  constructor(
    private readonly isEnabled: () => boolean,
    private readonly getCache: () => ExchangeRateCache | undefined,
    private readonly setCache: (cache: ExchangeRateCache) => Promise<void>,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Synchronous lookup invoked by the formula engine during =FX() evaluation.
   * Returns cached cross-rate immediately when available and triggers an
   * on-demand background refresh if the cache is missing or stale.
   */
  getRate(from: string, to: string, opts?: { allowFetch?: boolean }): number | null {
    const src = from.trim().toUpperCase();
    const dst = to.trim().toUpperCase();
    if (!src || !dst) return null;
    if (src === dst) return 1;

    const cache = this.getCache();
    const isStale = !cache || Date.now() - cache.fetchedAt > CACHE_TTL_MS;

    if (opts?.allowFetch !== false && isStale && this.isEnabled()) {
      const now = Date.now();
      if (!this.inFlight && now - this.lastFailedAt > RETRY_COOLDOWN_MS) {
        void this.refresh(false);
      }
    }

    if (!cache) return null;
    const fromRate = src === "USD" ? 1 : cache.rates[src];
    const toRate = dst === "USD" ? 1 : cache.rates[dst];
    if (
      typeof fromRate !== "number" ||
      typeof toRate !== "number" ||
      !Number.isFinite(fromRate) ||
      !Number.isFinite(toRate) ||
      fromRate <= 0 ||
      toRate <= 0
    ) {
      return null;
    }
    return toRate / fromRate;
  }

  async refresh(force = true): Promise<boolean> {
    if (!this.isEnabled()) return false;
    if (this.inFlight) return this.inFlight;
    if (!force) {
      const cache = this.getCache();
      if (cache && Date.now() - cache.fetchedAt <= CACHE_TTL_MS) {
        return true;
      }
    }

    this.inFlight = this.fetchAndStore();
    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }

  private async fetchAndStore(): Promise<boolean> {
    const fetched =
      (await this.tryFetchPrimary()) ?? (await this.tryFetchFallback());
    if (!fetched) {
      this.lastFailedAt = Date.now();
      return false;
    }

    this.lastFailedAt = 0;
    await this.setCache(fetched);
    for (const listener of this.listeners) {
      listener();
    }
    return true;
  }

  private async tryFetchPrimary(): Promise<ExchangeRateCache | null> {
    try {
      const res = await requestUrl({ url: PRIMARY_URL, method: "GET" });
      if (res.status < 200 || res.status >= 300) return null;
      const body = res.json as { usd?: Record<string, unknown> } | undefined;
      if (!body || typeof body.usd !== "object" || !body.usd) return null;
      const rates = normalizeRatesMap(body.usd);
      if (Object.keys(rates).length < 10) return null;
      return { rates, fetchedAt: Date.now(), source: "currency-api" };
    } catch {
      return null;
    }
  }

  private async tryFetchFallback(): Promise<ExchangeRateCache | null> {
    try {
      const res = await requestUrl({ url: FALLBACK_URL, method: "GET" });
      if (res.status < 200 || res.status >= 300) return null;
      const body = res.json as { rates?: Record<string, unknown> } | undefined;
      if (!body || typeof body.rates !== "object" || !body.rates) return null;
      const rates = normalizeRatesMap(body.rates);
      if (Object.keys(rates).length < 10) return null;
      return { rates, fetchedAt: Date.now(), source: "frankfurter" };
    } catch {
      return null;
    }
  }
}

function normalizeRatesMap(raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = { USD: 1 };
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      const code = key.trim().toUpperCase();
      if (/^[A-Z0-9]{2,10}$/.test(code)) {
        out[code] = val;
      }
    }
  }
  return out;
}
