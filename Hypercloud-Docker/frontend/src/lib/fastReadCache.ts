const PREFIX = 'hypercloud:fast-read:v1:';
const MAX_ENTRY_BYTES = 280_000;
const MAX_USER_BYTES = 900_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function currentUserScope(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const token = localStorage.getItem('token');
    const payload = token?.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')));
    return typeof claims.sub === 'string' ? claims.sub : null;
  } catch {
    return null;
  }
}

function storageKey(id: string): string | null {
  const scope = currentUserScope();
  return scope ? `${PREFIX}${scope}:${id}` : null;
}

export function fastReadCacheKey(parts: unknown): string {
  const value = JSON.stringify(parts);
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function readFastReadCache<T>(id: string): { data: T; savedAt: number } | null {
  const key = storageKey(id);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as { version?: number; savedAt?: number; data?: T };
    if (entry.version !== 1 || !entry.savedAt || Date.now() - entry.savedAt > MAX_AGE_MS || entry.data === undefined) {
      localStorage.removeItem(key);
      return null;
    }
    return { data: entry.data, savedAt: entry.savedAt };
  } catch {
    return null;
  }
}

export function writeFastReadCache(id: string, data: unknown): void {
  const key = storageKey(id);
  if (!key) return;
  try {
    const value = JSON.stringify({ version: 1, savedAt: Date.now(), data });
    if (value.length > MAX_ENTRY_BYTES) return;

    const scope = currentUserScope();
    if (!scope) return;
    const userPrefix = `${PREFIX}${scope}:`;
    const entries: Array<{ key: string; savedAt: number; size: number }> = [];
    let total = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const existingKey = localStorage.key(i);
      if (!existingKey?.startsWith(userPrefix) || existingKey === key) continue;
      const raw = localStorage.getItem(existingKey) || '';
      let savedAt = 0;
      try {
        savedAt = JSON.parse(raw).savedAt || 0;
      } catch {
        // Remove malformed cache entries when space is needed.
      }
      entries.push({ key: existingKey, savedAt, size: raw.length });
      total += raw.length;
    }

    entries.sort((a, b) => a.savedAt - b.savedAt);
    while (total + value.length > MAX_USER_BYTES && entries.length) {
      const oldest = entries.shift()!;
      localStorage.removeItem(oldest.key);
      total -= oldest.size;
    }
    localStorage.setItem(key, value);
  } catch {
    // The cache is an optimization only; private app features must still work without it.
  }
}

export function clearFastReadCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
  } catch {
    // Logout and authentication remain primary; cache cleanup is best-effort.
  }
}