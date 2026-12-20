const MAX_RETRY_DELAY_MS = 5 * 60 * 1000;
const MIN_RETRY_DELAY_MS = 250;
const JITTER_MS = 250;

function retryAfterHeader(error: any): string | undefined {
  const headers = error?.response?.headers;
  const value = headers?.get?.("retry-after") ?? headers?.["retry-after"];
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : undefined;
}

export function retryAfterDelayMs(
  error: unknown,
  now = Date.now(),
): number | undefined {
  const raw = retryAfterHeader(error);
  if (!raw) return undefined;

  const seconds = Number(raw);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(raw) - now;
  if (!Number.isFinite(delay) || delay < 0) return undefined;
  return Math.min(MAX_RETRY_DELAY_MS, delay);
}

export function retryDelayMs(
  error: unknown,
  attempt: number,
  now = Date.now(),
  random = Math.random,
): number {
  const advertised = retryAfterDelayMs(error, now);
  const exponential = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt));
  const base = advertised ?? exponential;
  const jitter = Math.floor(Math.max(0, Math.min(1, random())) * JITTER_MS);
  return Math.min(
    MAX_RETRY_DELAY_MS,
    Math.max(MIN_RETRY_DELAY_MS, base + jitter),
  );
}

export function isQuotaRetry(error: unknown): boolean {
  const status = (error as any)?.response?.status;
  return status === 429 || status === 503;
}