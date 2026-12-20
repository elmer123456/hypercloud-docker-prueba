export type PersistedUpload = {
  id: string;
  name: string;
  file: File;
  dir: string;
  basePath: string;
  targetId?: string;
  batch: string;
  sessionId?: string;
  mode?: 'simple' | 'multipart' | 'direct' | 'direct-multipart' | 'sharded';
  directUploadUrl?: string;
  directOffset?: number;
  accountId?: string;
  accountName?: string;
  partSize?: number;
  parts?: number;
  completedParts: number[];
  sessionRestarts?: number;
  retryAttempts?: number;
  retryAt?: number;
  state: 'queued' | 'paused' | 'error';
  error?: string;
  createdAt: number;
};

const DB_NAME = 'hypercloud-upload-queue';
const STORE_NAME = 'tasks';
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('El almacenamiento local de subidas no está disponible.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la cola local.'));
  }).catch(error => {
    dbPromise = null;
    throw error;
  });
  return dbPromise!;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Error de almacenamiento local.'));
  });
}

export async function saveUploadTask(task: PersistedUpload): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  tx.objectStore(STORE_NAME).put(task);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar la subida.'));
    tx.onabort = () => reject(tx.error || new Error('Se canceló el guardado de la subida.'));
  });
}

export async function listUploadTasks(): Promise<PersistedUpload[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const tasks = await requestResult(tx.objectStore(STORE_NAME).getAll());
  const expiration = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const active = tasks.filter(task => task.createdAt >= expiration);
  await Promise.all(tasks.filter(task => task.createdAt < expiration).map(task => removeUploadTask(task.id)));
  return active;
}

export async function removeUploadTask(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  tx.objectStore(STORE_NAME).delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo limpiar la subida completada.'));
    tx.onabort = () => reject(tx.error || new Error('Se canceló la limpieza de la subida.'));
  });
}
