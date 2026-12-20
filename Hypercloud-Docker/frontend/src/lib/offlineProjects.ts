import { api } from '../services/api';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';

export type OfflineProjectOperation =
  | { kind: 'create'; projectId: string; data: Record<string, unknown> }
  | { kind: 'update'; projectId: string; baseUpdatedAt: string | null; data: Record<string, unknown> }
  | { kind: 'addUpdate'; projectId: string; updateId: string; data: Record<string, unknown> }
  | { kind: 'deleteUpdate'; projectId: string; updateId: string };

export type OfflineProjectState = {
  projects: any[];
  details: Record<string, any>;
  queue: OfflineProjectOperation[];
  conflictTargets: Record<string, string>;
  lastSyncedAt: Record<string, string>;
  savedAt: number;
};

const DB_NAME = 'hypercloud-projects-offline-v1';
const DB_VERSION = 1;
const PIN_PREFIX = 'hypercloud:projects-offline-pin:v1:';
const LOCK_PREFIX = 'hypercloud:projects-offline-lock:v1:';
const PIN_MARKER = 'hypercloud-projects-offline-pin-v1:';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let dbPromise: Promise<IDBDatabase> | undefined;
let syncPromise: Promise<{ pending: number; synced: number }> | undefined;

function userIdFromToken(): string | null {
  try {
    const payload = localStorage.getItem('token')?.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')));
    return typeof claims.sub === 'string' ? claims.sub : null;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys', { keyPath: 'userId' });
      if (!db.objectStoreNames.contains('states')) db.createObjectStore('states', { keyPath: 'userId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la copia local.'));
  });
  return dbPromise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Falló la copia local.'));
    tx.onabort = () => reject(tx.error || new Error('Se canceló la copia local.'));
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo leer la copia local.'));
  });
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  return Uint8Array.from(binary, value => value.charCodeAt(0));
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function emptyState(): OfflineProjectState {
  return { projects: [], details: {}, queue: [], conflictTargets: {}, lastSyncedAt: {}, savedAt: Date.now() };
}

export async function saveOfflineProjectKey(key: CryptoKey): Promise<void> {
  const userId = userIdFromToken();
  if (!userId || typeof indexedDB === 'undefined') return;
  const db = await openDb();
  const tx = db.transaction('keys', 'readwrite');
  tx.objectStore('keys').put({ userId, key, savedAt: Date.now() });
  await transactionDone(tx);
}

export async function ensureOfflineProjectKey(key?: CryptoKey | null): Promise<CryptoKey | null> {
  if (key) {
    await saveOfflineProjectKey(key);
    return key;
  }
  const existing = await readOfflineProjectKey();
  if (existing) return existing;
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await saveOfflineProjectKey(generated);
  return generated;
}

export async function readOfflineProjectKey(userId = userIdFromToken()): Promise<CryptoKey | null> {
  if (!userId || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openDb();
    const tx = db.transaction('keys', 'readonly');
    const record = await requestValue<{ key?: CryptoKey } | undefined>(tx.objectStore('keys').get(userId));
    await transactionDone(tx);
    return record?.key || null;
  } catch {
    return null;
  }
}

export async function readOfflineProjectState(key: CryptoKey): Promise<OfflineProjectState | null> {
  const userId = userIdFromToken();
  if (!userId || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openDb();
    const tx = db.transaction('states', 'readonly');
    const record = await requestValue<{ iv: string; ciphertext: string } | undefined>(tx.objectStore('states').get(userId));
    await transactionDone(tx);
    if (!record) return null;
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asArrayBuffer(fromBase64(record.iv)) },
      key,
      asArrayBuffer(fromBase64(record.ciphertext)),
    );
    const parsed = JSON.parse(decoder.decode(clear)) as Partial<OfflineProjectState>;
    return {
      ...emptyState(),
      ...parsed,
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      details: parsed.details && typeof parsed.details === 'object' ? parsed.details : {},
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      conflictTargets: parsed.conflictTargets || {},
      lastSyncedAt: parsed.lastSyncedAt || {},
    };
  } catch {
    return null;
  }
}

export async function writeOfflineProjectState(key: CryptoKey, state: OfflineProjectState): Promise<void> {
  const userId = userIdFromToken();
  if (!userId || typeof indexedDB === 'undefined') return;
  await saveOfflineProjectKey(key);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify({ ...state, savedAt: Date.now() })),
  );
  const db = await openDb();
  const tx = db.transaction('states', 'readwrite');
  tx.objectStore('states').put({
    userId,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
    savedAt: Date.now(),
  });
  await transactionDone(tx);
}

export async function hasOfflineProjectAccess(): Promise<boolean> {
  const userId = userIdFromToken();
  if (!userId || typeof indexedDB === 'undefined') return false;
  try {
    if (!localStorage.getItem(`${PIN_PREFIX}${userId}`)) return false;
    const key = await readOfflineProjectKey(userId);
    if (!key) return false;
    return !!(await readOfflineProjectState(key));
  } catch {
    return false;
  }
}

async function derivePinKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asArrayBuffer(salt), iterations: 600_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function saveOfflineProjectPin(pin: string): Promise<void> {
  const userId = userIdFromToken();
  if (!userId || !pin || typeof localStorage === 'undefined') return;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePinKey(pin, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(`${PIN_MARKER}${userId}`),
  );
  localStorage.setItem(`${PIN_PREFIX}${userId}`, JSON.stringify({
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  }));
  localStorage.removeItem(`${LOCK_PREFIX}${userId}`);
}

export async function verifyOfflineProjectPin(pin: string): Promise<boolean> {
  const userId = userIdFromToken();
  if (!userId) return false;
  const credential = localStorage.getItem(`${PIN_PREFIX}${userId}`);
  if (!credential) return false;
  const lockKey = `${LOCK_PREFIX}${userId}`;
  let lock = { attempts: 0, until: 0 };
  try {
    lock = { ...lock, ...JSON.parse(localStorage.getItem(lockKey) || '{}') };
  } catch {
    // Ignore malformed local throttling data.
  }
  if (lock.until > Date.now()) throw new Error('Demasiados intentos offline. Espera 15 minutos y vuelve a intentarlo.');
  try {
    const stored = JSON.parse(credential);
    const key = await derivePinKey(pin, fromBase64(stored.salt));
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asArrayBuffer(fromBase64(stored.iv)) },
      key,
      asArrayBuffer(fromBase64(stored.ciphertext)),
    );
    if (decoder.decode(clear) !== `${PIN_MARKER}${userId}`) throw new Error('PIN inválido.');
    localStorage.removeItem(lockKey);
    return true;
  } catch {
    const attempts = lock.attempts + 1;
    localStorage.setItem(lockKey, JSON.stringify({
      attempts: attempts >= 5 ? 0 : attempts,
      until: attempts >= 5 ? Date.now() + 15 * 60_000 : 0,
    }));
    return false;
  }
}

export async function canSyncProjectQueueOnWifi(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.onLine) return false;
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await Network.getStatus();
      return status.connected && status.connectionType === 'wifi';
    } catch {
      return false;
    }
  }
  const connection = (navigator as Navigator & { connection?: { type?: string } }).connection;
  if (!connection?.type) return true;
  return connection.type === 'wifi' || connection.type === 'ethernet';
}

function conflictName(name: string): string {
  const suffix = ' (copia de conflicto offline)';
  return `${name.slice(0, Math.max(1, 120 - suffix.length))}${suffix}`;
}

export async function syncOfflineProjectQueue(key: CryptoKey): Promise<{ pending: number; synced: number }> {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    if (!(await canSyncProjectQueueOnWifi()) || !sessionStorage.getItem('hypercloud-pin-token')) {
      const state = await readOfflineProjectState(key);
      return { pending: state?.queue.length || 0, synced: 0 };
    }
    let state = (await readOfflineProjectState(key)) || emptyState();
    let synced = 0;
    for (const operation of [...state.queue]) {
      if (!(await canSyncProjectQueueOnWifi())) break;
      try {
        if (operation.kind === 'create') {
          const { data } = await api.post('/projects', { ...operation.data, id: operation.projectId }, { timeout: 75_000 });
          state.lastSyncedAt[operation.projectId] = data.updatedAt || new Date().toISOString();
        } else if (operation.kind === 'update') {
          const conflictId = state.conflictTargets[operation.projectId];
          if (conflictId) {
            await api.post('/projects', {
              ...operation.data,
              id: conflictId,
              name: conflictName(String(operation.data.name || 'Proyecto')),
            }, { timeout: 75_000 });
          } else {
            const { data: current } = await api.get(`/projects/${operation.projectId}`, { timeout: 75_000 });
            const expected = state.lastSyncedAt[operation.projectId] || operation.baseUpdatedAt;
            if (expected && new Date(current.updatedAt).getTime() !== new Date(expected).getTime()) {
              const id = crypto.randomUUID();
              state.conflictTargets[operation.projectId] = id;
              await writeOfflineProjectState(key, state);
              await api.post('/projects', {
                ...operation.data,
                id,
                name: conflictName(String(operation.data.name || current.name || 'Proyecto')),
              }, { timeout: 75_000 });
              state.lastSyncedAt[id] = new Date().toISOString();
            } else {
              await api.put(`/projects/${operation.projectId}`, operation.data, { timeout: 75_000 });
              const { data: updated } = await api.get(`/projects/${operation.projectId}`, { timeout: 75_000 });
              state.lastSyncedAt[operation.projectId] = updated.updatedAt;
            }
          }
        } else if (operation.kind === 'addUpdate') {
          const targetId = state.conflictTargets[operation.projectId] || operation.projectId;
          await api.post(`/projects/${targetId}/updates`, { ...operation.data, id: operation.updateId }, { timeout: 75_000 });
        } else {
          const targetId = state.conflictTargets[operation.projectId] || operation.projectId;
          await api.delete(`/projects/${targetId}/updates/${operation.updateId}`, { timeout: 75_000 });
        }
        state.queue = state.queue.filter(item => item !== operation);
        synced += 1;
        await writeOfflineProjectState(key, state);
      } catch {
        break;
      }
    }
    return { pending: state.queue.length, synced };
  })().finally(() => {
    syncPromise = undefined;
  });
  return syncPromise;
}