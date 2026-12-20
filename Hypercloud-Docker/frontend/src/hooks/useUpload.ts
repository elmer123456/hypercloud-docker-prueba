import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { useUI } from '../store';
import { errorMessage } from '../lib/format';
import { listUploadTasks, removeUploadTask, saveUploadTask, type PersistedUpload } from '../lib/uploadQueue';
import { isQuotaRetry, retryDelayMs } from '../lib/uploadRetry';

export type UploadItem = { file: File; dir: string };
type UploadInput = FileList | File[] | UploadItem[] | AsyncIterable<UploadItem>;
const CONCURRENCY = 2;
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Carga cancelada.', 'AbortError'));
  const timer = window.setTimeout(() => { cleanup(); resolve(); }, ms);
  const onAbort = () => { window.clearTimeout(timer); cleanup(); reject(new DOMException('Carga cancelada.', 'AbortError')); };
  const cleanup = () => signal?.removeEventListener('abort', onAbort);
  signal?.addEventListener('abort', onAbort, { once: true });
});
const activeTasks = new Set<string>();
const activeControllers = new Map<string, AbortController>();
const activeSessions = new Map<string, string>();
const cancelledBeforeStart = new Set<string>();
const retryTimers = new Map<string, number>();
const MAX_PERSISTED_FILE_SIZE = 512 * 1024 * 1024;
const persistUploadTask = async (task: PersistedUpload) => {
  if (task.file.size > MAX_PERSISTED_FILE_SIZE) return;
  await saveUploadTask(task).catch(() => {});
};
const UPLOAD_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const CONTROL_REQUEST_TIMEOUT_MS = 60 * 1000;
const PROGRESS_INTERVAL = 180;
const DIRECT_CHUNK_SIZE = 32 * 1024 * 1024;

async function retry<T>(
  fn: () => Promise<T>,
  times = 2,
  signal?: AbortSignal,
  onRetry?: (error: unknown, delay: number) => Promise<void>,
  onReady?: () => Promise<void>,
): Promise<T> {
  for (let i = 0; ; i += 1) {
    try { return await fn(); }
    catch (e: any) {
      if (signal?.aborted) throw e;
      const status = e?.response?.status;
      const retryableConflict = status === 409 && e?.response?.data?.error === "DIRECT_UPLOAD_NOT_READY";
      if (i >= (retryableConflict ? 8 : times) || (status && status < 500 && status !== 429 && status !== 408 && !retryableConflict)) throw e;
      const delay = retryDelayMs(e, i);
      await onRetry?.(e, delay);
      await sleep(delay, signal);
      await onReady?.();
    }
  }
}

type DrivePutResult = { done: boolean; offset: number | null };

function drivePut(url: string, body: Blob | null, contentRange: string, mime: string, onProgress?: (loaded: number) => void, signal?: AbortSignal): Promise<DrivePutResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (signal?.aborted) return reject(new DOMException('Carga cancelada.', 'AbortError'));
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Range', contentRange);
    if (body) xhr.setRequestHeader('Content-Type', mime || 'application/octet-stream');
    xhr.responseType = 'text';
    xhr.timeout = 5 * 60 * 1000;
    if (body && onProgress) xhr.upload.onprogress = event => onProgress(event.loaded);
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.onload = () => {
      cleanup();
      if (xhr.status === 308) {
        const match = /bytes=0-(\d+)/i.exec(xhr.getResponseHeader('Range') || '');
        resolve({ done: false, offset: match ? Number(match[1]) + 1 : null });
      } else if (xhr.status === 200 || xhr.status === 201) {
        resolve({ done: true, offset: null });
      } else {
        const error: any = new Error(`Google Drive respondió ${xhr.status}: ${xhr.responseText || 'falló la carga'}`);
        error.response = {
          status: xhr.status,
          data: { message: xhr.responseText },
          headers: { 'retry-after': xhr.getResponseHeader('Retry-After') || undefined },
        };
        if (xhr.status === 404) error.code = 'DIRECT_SESSION_EXPIRED';
        reject(error);
      }
    };
    xhr.onerror = () => {
      cleanup();
      const error: any = new Error('Se interrumpió la conexión con Google Drive.');
      error.response = { status: 0, data: {} };
      reject(error);
    };
    xhr.ontimeout = () => {
      cleanup();
      const error: any = new Error('La carga a Google Drive agotó el tiempo de espera.');
      error.response = { status: 0, data: {} };
      reject(error);
    };
    xhr.onabort = () => { cleanup(); reject(new DOMException('Carga cancelada.', 'AbortError')); };
    xhr.send(body);
  });
}

function providerPartPut(
  url: string,
  body: Blob,
  onProgress?: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (signal?.aborted) return reject(new DOMException('Carga cancelada.', 'AbortError'));
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'text';
    xhr.timeout = UPLOAD_REQUEST_TIMEOUT_MS;
    xhr.withCredentials = false;
    xhr.upload.onprogress = event => onProgress?.(event.loaded);
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag');
        if (etag) return resolve(etag);
        const error: any = new Error('El proveedor no expuso el ETag para confirmar la parte.');
        error.code = 'DIRECT_PART_ETAG_UNAVAILABLE';
        error.response = { status: xhr.status, data: {} };
        return reject(error);
      }
      const error: any = new Error(`El proveedor rechazó la parte (${xhr.status}).`);
      error.response = { status: xhr.status, data: { message: xhr.responseText } };
      reject(error);
    };
    xhr.onerror = () => {
      cleanup();
      const error: any = new Error('No se pudo leer la respuesta de la carga directa del proveedor.');
      error.response = { status: 0, data: {} };
      reject(error);
    };
    xhr.ontimeout = () => {
      cleanup();
      const error: any = new Error('La carga directa del proveedor agotó el tiempo de espera.');
      error.response = { status: 0, data: {} };
      reject(error);
    };
    xhr.onabort = () => { cleanup(); reject(new DOMException('Carga cancelada.', 'AbortError')); };
    xhr.send(body);
  });
}

async function driveOffset(task: PersistedUpload, size: number, fallback: number, signal?: AbortSignal): Promise<number> {
  if (!task.sessionId) throw new Error('Falta la sesión de Hypercloud para consultar el avance.');
  try {
    const { data } = await api.get(`/uploads/${task.sessionId}/direct-status`, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS });
    return data.done ? size : Math.max(0, Math.min(size, Number(data.offset ?? fallback)));
  } catch (error: any) {
    if (error?.response?.status === 404) {
      error.code = 'DIRECT_SESSION_EXPIRED';
      throw error;
    }
    throw error;
  }
}

async function completeDirectUpload(task: PersistedUpload, signal?: AbortSignal): Promise<void> {
  if (!task.sessionId || !task.accountId) throw new Error('No se pudo identificar la sesión de Drive para finalizar la carga.');
  const payload = {
    sessionId: task.sessionId,
    accountId: task.accountId,
    name: task.file.name,
    size: task.file.size,
    mime: task.file.type || undefined,
    path: [task.basePath === '/' ? '' : task.basePath, task.dir].filter(Boolean).join('/') || '/',
  };
  const deadline = Date.now() + 3 * 60 * 1000;
  let delay = 500;
  let lastError: any;

  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Carga cancelada.', 'AbortError');

    try {
      const { data: current } = await api.get(`/uploads/${task.sessionId}`, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS });
      if (current.status === 'complete') return;
      if (current.inProgress) {
        await sleep(delay, signal);
        delay = Math.min(5000, Math.round(delay * 1.6));
        continue;
      }
    } catch (error: any) {
      const status = error?.response?.status;
      if (status !== 404 && status !== 408 && status !== 429 && !(status >= 500) && status) throw error;
      lastError = error;
    }

    try {
      const { data: result } = await api.post('/uploads/direct-complete', payload, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS });
      if (result?.status !== 'processing') return;
    } catch (error: any) {
      const status = error?.response?.status;
      const code = error?.response?.data?.error;
      const pending = status === 409 && (code === 'DIRECT_UPLOAD_NOT_READY' || code === 'UPLOAD_IN_PROGRESS');
      const transient = !status || status === 408 || status === 429 || status >= 500;
      if (!pending && !transient) {
        if (status === 409 && code === 'UPLOAD_MISMATCH') {
          error.message = 'Drive recibió el archivo, pero Hypercloud no pudo verificar sus datos. No vuelvas a subirlo todavía; conserva esta tarea para reintentar.';
        }
        throw error;
      }
      lastError = error;
    }

    await sleep(delay, signal);
    delay = Math.min(5000, Math.round(delay * 1.6));
  }

  const error = new Error('Google Drive confirmó la carga, pero Hypercloud sigue registrando el archivo. La tarea queda guardada para reanudar; no vuelvas a seleccionarlo ni subirlo.');
  (error as any).response = { status: 408, data: { error: 'DIRECT_UPLOAD_FINALIZING', message: error.message } };
  (error as any).cause = lastError;
  throw error;
}

async function uploadDirectFile(
  task: PersistedUpload,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
  onRetry?: (error: unknown, delay: number) => Promise<void>,
  onReady?: () => Promise<void>,
): Promise<void> {
  const url = task.directUploadUrl;
  if (!url) throw new Error('Falta la sesión directa de Google Drive; vuelve a iniciar la carga.');
  let offset = await driveOffset(task, task.file.size, task.directOffset || 0, signal);
  onProgress(task.file.size ? offset * 100 / task.file.size : 100);
  let failures = 0;
  while (offset < task.file.size) {
    const start = offset;
    const end = Math.min(task.file.size, start + DIRECT_CHUNK_SIZE);
    try {
      const result = await drivePut(
        url,
        task.file.slice(start, end),
        `bytes ${start}-${end - 1}/${task.file.size}`,
        task.file.type || 'application/octet-stream',
        loaded => onProgress(Math.min(99, (start + loaded) * 100 / (task.file.size || 1))),
        signal,
      );
      offset = result.done ? task.file.size : result.offset ?? await driveOffset(task, task.file.size, end, signal);
      if (offset <= start) throw new Error('Google Drive no confirmó el avance de la carga.');
      failures = 0;
    } catch (error: any) {
      if (signal?.aborted || error?.code === 'DIRECT_SESSION_EXPIRED') throw error;
      if (failures >= 4) throw error;
      const delay = retryDelayMs(error, failures);
      await onRetry?.(error, delay);
      failures += 1;
      await sleep(delay, signal);
      await onReady?.();
      offset = await driveOffset(task, task.file.size, offset, signal);
      if (offset >= task.file.size) break;
    }
    task.directOffset = offset;
    await persistUploadTask(task);
    onProgress(task.file.size ? offset * 100 / task.file.size : 100);
  }
}

export function fromFileList(list: FileList | File[]): UploadItem[] {
  return Array.from(list).map(file => {
    const relativePath = (file as any).webkitRelativePath || '';
    const dir = relativePath.includes('/') ? relativePath.slice(0, relativePath.lastIndexOf('/')) : '';
    return { file, dir };
  });
}

/** Captures DataTransfer entries synchronously, then streams each discovered file to upload workers. */
export function fromDataTransfer(dt: DataTransfer): AsyncIterable<UploadItem> | UploadItem[] {
  const entries = Array.from(dt.items || [])
    .map(item => (item as any).webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return fromFileList(dt.files);

  return (async function* dataTransferFiles() {
    const queue: { entry: any; dir: string }[] = entries.map(entry => ({ entry, dir: '' }));
    let cursor = 0;
    while (cursor < queue.length) {
      const { entry, dir } = queue[cursor++];
      if (entry.isFile) {
        const file: File = await new Promise((resolve, reject) => entry.file(resolve, reject));
        yield { file, dir };
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const childDir = dir ? `${dir}/${entry.name}` : entry.name;
        while (true) {
          const batch: any[] = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) break;
          for (const child of batch) {
            if (child.isFile) {
              const file: File = await new Promise((resolve, reject) => child.file(resolve, reject));
              yield { file, dir: childDir };
            } else if (child.isDirectory) {
              queue.push({ entry: child, dir: childDir });
            }
          }
        }
      }
    }
  })();
}

function isAsyncIterable(value: any): value is AsyncIterable<UploadItem> {
  return !!value && typeof value[Symbol.asyncIterator] === 'function';
}

function isLostUploadSession(error: any) {
  return error?.response?.status === 404 && error?.response?.data?.error === 'UPLOAD_NOT_FOUND';
}

function isTemporaryFailure(error: any) {
  const status = error?.response?.status;
  return !status || status >= 500 || status === 408 || status === 409 || status === 429;
}

function invalidateFiles(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['files'] });
  void queryClient.invalidateQueries({ queryKey: ['accounts'] });
}

async function runTask(
  task: PersistedUpload,
  queryClient: ReturnType<typeof useQueryClient>,
  setUpload: (u: { id: string; name: string; progress: number; status: 'uploading' | 'paused' | 'done' | 'error'; error?: string; phase?: 'preparing' | 'sending' | 'finalizing'; retryAt?: number }) => void,
) {
  if (cancelledBeforeStart.delete(task.id)) return false;
  if (activeTasks.has(task.id)) return false;
  const pendingTimer = retryTimers.get(task.id);
  if (pendingTimer) window.clearTimeout(pendingTimer);
  retryTimers.delete(task.id);
  activeTasks.add(task.id);
  const controller = new AbortController();
  activeControllers.set(task.id, controller);
  if (task.sessionId) activeSessions.set(task.id, task.sessionId);
  const signal = controller.signal;
  let lastProgressAt = 0;
  let lastProgress = 0;
  let displayAccount = '';
  let scheduleAt: number | undefined;
  const displayName = () => displayAccount ? `${task.name} → ${displayAccount}` : task.name;
  const reportRetry = async (error: unknown, delay: number) => {
    task.retryAttempts = (task.retryAttempts || 0) + 1;
    task.retryAt = Date.now() + delay;
    task.state = 'paused';
    task.error = isQuotaRetry(error)
      ? 'El proveedor indicó límite o saturación; se respetará la espera antes de reintentar.'
      : 'Error temporal de conexión; reintento automático en curso.';
    await persistUploadTask(task);
    setUpload({ id: task.id, name: displayName(), progress: lastProgress, status: 'paused', error: task.error, retryAt: task.retryAt });
  };
  const clearRetry = async () => {
    task.retryAt = undefined;
    task.state = 'queued';
    task.error = undefined;
    await persistUploadTask(task);
    setUpload({ id: task.id, name: displayName(), progress: lastProgress, status: 'uploading', phase: 'sending' });
  };
  const setProgress = (progress: number, force = false) => {
    const now = Date.now();
    if (!force && now - lastProgressAt < PROGRESS_INTERVAL && progress < 100) {
      lastProgress = progress;
      return;
    }
    lastProgressAt = now;
    lastProgress = progress;
    setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress, status: 'uploading', phase: 'sending' });
  };
  const setTaskState = async (state: PersistedUpload['state'], error?: string) => {
    task.state = state;
    task.error = error;
    await persistUploadTask(task);
  };
  setUpload({ id: task.id, name: task.name, progress: lastProgress, status: 'uploading', phase: 'preparing' });

  try {
    let status: any;
    if (task.sessionId) {
      try {
        status = (await api.get(`/uploads/${task.sessionId}`, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS })).data;
        if (status.status === 'complete') {
          await removeUploadTask(task.id).catch(() => {});
          setUpload({ id: task.id, name: task.name, progress: 100, status: 'done' });
          invalidateFiles(queryClient);
          return true;
        }
        if (status.inProgress && status.mode === 'simple') {
          for (let check = 0; check < 15; check += 1) {
            await sleep(1000, signal);
            status = (await api.get(`/uploads/${task.sessionId}`, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS })).data;
            if (status.status === 'complete') {
              await removeUploadTask(task.id).catch(() => {});
              setUpload({ id: task.id, name: task.name, progress: 100, status: 'done' });
              invalidateFiles(queryClient);
              return true;
            }
            if (!status.inProgress) break;
          }
        }
      } catch (error: any) {
        if (error?.response?.status !== 404) throw error;
        if (task.mode === 'direct' && task.directUploadUrl && task.accountId) {
          status = { status: 'active', mode: 'direct', account: { id: task.accountId, name: task.accountName } };
        } else {
          task.sessionId = undefined;
          task.mode = undefined;
          task.directUploadUrl = undefined;
          task.directOffset = undefined;
          task.accountId = undefined;
          task.accountName = undefined;
          task.completedParts = [];
          await persistUploadTask(task);
        }
      }
    }

    if (!task.sessionId) {
      status = (await retry(() => api.post('/uploads/init', {
        name: task.file.name,
        size: task.file.size,
        mime: task.file.type || undefined,
        path: [task.basePath === '/' ? '' : task.basePath, task.dir].filter(Boolean).join('/') || '/',
        batch: task.batch,
        accountId: task.targetId || undefined,
      }, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS }), 2, signal, reportRetry, clearRetry)).data;
      task.sessionId = status.id;
      activeSessions.set(task.id, status.id);
      task.mode = status.mode;
      task.partSize = status.partSize;
      task.parts = status.parts;
      task.completedParts = [];
      task.directUploadUrl = status.mode === 'direct' ? status.uploadUrl : undefined;
      task.directOffset = status.mode === 'direct' ? 0 : undefined;
      task.accountId = status.account?.id;
      task.accountName = status.account?.name;
      displayAccount = status.account?.name || '';
      task.state = 'queued';
      task.error = undefined;
      await persistUploadTask(task);
    } else {
      displayAccount = status?.account?.name || task.accountName || displayAccount;
      task.mode = status?.mode || task.mode;
      task.partSize = status?.partSize || task.partSize;
      task.parts = status?.parts || task.parts;
      task.directUploadUrl = status?.uploadUrl || task.directUploadUrl;
      task.accountId = status?.account?.id || task.accountId;
      task.accountName = status?.account?.name || task.accountName;
    }

    if (task.mode === 'direct') {
      if (!task.accountId) throw new Error('No se identificó la cuenta de Google Drive para completar la carga.');
      setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: lastProgress, status: 'uploading', phase: 'sending' });
      await uploadDirectFile(task, progress => setProgress(Math.min(99, Math.round(progress * 100) / 100)), signal, reportRetry, clearRetry);
      setUpload({ id: task.id, name: displayName(), progress: 99, status: 'uploading', phase: 'finalizing' });
      await completeDirectUpload(task, signal);
    } else if (task.mode === 'simple') {
      // A short file-picker/app interruption does not force a restart; send again only if the server confirms no active request.
      status = (await api.get(`/uploads/${task.sessionId}`, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS })).data;
      if (status.status === 'complete') {
        await removeUploadTask(task.id).catch(() => {});
        setUpload({ id: task.id, name: task.name, progress: 100, status: 'done' });
        invalidateFiles(queryClient);
        return true;
      }
      if (status.inProgress) {
        await setTaskState('paused', 'El servidor sigue recibiendo este archivo. Se comprobará de nuevo al reanudar.');
        setUpload({ id: task.id, name: task.name, progress: 0, status: 'paused', error: task.error });
        return false;
      }
      setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: lastProgress, status: 'uploading', phase: 'sending' });
      await retry(() => api.put(`/uploads/${task.sessionId}/simple`, task.file, {
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
        timeout: UPLOAD_REQUEST_TIMEOUT_MS,
        onUploadProgress: event => setProgress(Math.min(99, Math.round((event.loaded * 100 / (event.total || task.file.size || 1)) * 100) / 100)),
      }), 2, signal, reportRetry, clearRetry);
    } else {
      const size = task.partSize || 8 * 1024 * 1024;
      const totalParts = task.parts || Math.max(1, Math.ceil(task.file.size / size));
      const complete = new Set<number>((status?.completedParts || task.completedParts || []).map(Number));
      task.completedParts = [...complete];
      await persistUploadTask(task);
      let sentBefore = [...complete].reduce((sum, n) => sum + Math.min(size, Math.max(0, task.file.size - (n - 1) * size)), 0);
      let directMultipartEnabled = task.mode === 'direct-multipart';
      const signedPartUrls = new Map<number, string>();
      setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: lastProgress, status: 'uploading', phase: 'sending' });
      for (let part = 1; part <= totalParts; part += 1) {
        if (complete.has(part)) continue;
        const chunk = task.file.slice((part - 1) * size, Math.min(task.file.size, part * size));
        let directPartSent = 0;
        const reportPartProgress = (loaded: number) => {
          directPartSent = Math.max(directPartSent, Math.min(chunk.size, loaded));
          setProgress(Math.min(99, Math.round(((sentBefore + directPartSent) * 100 / (task.file.size || 1)) * 100) / 100));
        };
        if (directMultipartEnabled) {
          try {
            if (!signedPartUrls.has(part)) {
              const requestedParts = Array.from(
                { length: Math.min(16, totalParts - part + 1) },
                (_, offset) => part + offset,
              ).filter(candidate => !complete.has(candidate));
              const { data: signed } = await retry(() => api.post(`/uploads/${task.sessionId}/parts/urls`, {
                parts: requestedParts,
              }, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS }), 2, signal, reportRetry, clearRetry);
              for (const item of signed.parts || []) {
                const itemPart = Number(item.part);
                const expectedSize = Math.min(size, Math.max(0, task.file.size - (itemPart - 1) * size));
                if (!requestedParts.includes(itemPart) || Number(item.size) !== expectedSize || typeof item.url !== 'string') {
                  throw new Error('El proveedor devolvió una firma de parte inesperada.');
                }
                signedPartUrls.set(itemPart, item.url);
              }
            }
            const url = signedPartUrls.get(part);
            if (!url) throw new Error('El proveedor no devolvió la URL firmada para la parte.');
            const etag = await providerPartPut(url, chunk, reportPartProgress, signal);
            await retry(() => api.post(`/uploads/${task.sessionId}/parts/${part}/confirm`, {
              etag,
              size: chunk.size,
            }, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS }), 2, signal, reportRetry, clearRetry);
          } catch (directError: any) {
            if (signal?.aborted) throw directError;
            directMultipartEnabled = false;
            signedPartUrls.clear();
            await retry(() => api.put(`/uploads/${task.sessionId}/parts/${part}`, chunk, {
              headers: { 'Content-Type': 'application/octet-stream' },
              signal,
              timeout: UPLOAD_REQUEST_TIMEOUT_MS,
              onUploadProgress: event => reportPartProgress(event.loaded),
            }), 2, signal, reportRetry, clearRetry);
          }
        } else {
          await retry(() => api.put(`/uploads/${task.sessionId}/parts/${part}`, chunk, {
            headers: { 'Content-Type': 'application/octet-stream' },
            signal,
            timeout: UPLOAD_REQUEST_TIMEOUT_MS,
            onUploadProgress: event => setProgress(Math.min(99, Math.round(((sentBefore + event.loaded) * 100 / (task.file.size || 1)) * 100) / 100)),
          }), 2, signal, reportRetry, clearRetry);
        }
        sentBefore += chunk.size;
        complete.add(part);
        task.completedParts = [...complete];
        task.state = 'queued';
        await persistUploadTask(task);
      }
      setUpload({ id: task.id, name: displayName(), progress: 99, status: 'uploading', phase: 'finalizing' });
      await retry(() => api.post(`/uploads/${task.sessionId}/complete`, {}, { signal, timeout: CONTROL_REQUEST_TIMEOUT_MS }), 2, signal, reportRetry, clearRetry);
    }

    task.retryAt = undefined;
    task.retryAttempts = 0;
    await removeUploadTask(task.id).catch(() => {});
    setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: 100, status: 'done' });
    invalidateFiles(queryClient);
    return true;
  } catch (error: any) {
    if (signal.aborted) {
      if (task.sessionId) await api.delete(`/uploads/${task.sessionId}`, { timeout: CONTROL_REQUEST_TIMEOUT_MS }).catch(() => {});
      await removeUploadTask(task.id).catch(() => {});
      useUI.getState().removeUpload(task.id);
      return false;
    }
    if (isLostUploadSession(error) && task.sessionId && (task.sessionRestarts || 0) < 2) {
      task.sessionRestarts = (task.sessionRestarts || 0) + 1;
      task.sessionId = undefined;
      task.mode = undefined;
      task.directUploadUrl = undefined;
      task.directOffset = undefined;
      task.accountId = undefined;
      task.accountName = undefined;
      task.partSize = undefined;
      task.parts = undefined;
      task.completedParts = [];
      await setTaskState('queued', 'El servidor reinició la sesión; reiniciando la carga del archivo.');
      setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: 0, status: 'paused', error: task.error });
      window.setTimeout(() => { void runTask(task, queryClient, setUpload); }, 750);
      return false;
    }
    if (error?.code === 'DIRECT_SESSION_EXPIRED' && task.sessionId && (task.sessionRestarts || 0) < 2) {
      task.sessionRestarts = (task.sessionRestarts || 0) + 1;
      await api.delete(`/uploads/${task.sessionId}`).catch(() => {});
      task.sessionId = undefined;
      task.mode = undefined;
      task.directUploadUrl = undefined;
      task.directOffset = undefined;
      task.accountId = undefined;
      task.accountName = undefined;
      task.completedParts = [];
      await setTaskState('queued', 'La sesión de Drive venció; se reiniciará la carga.');
      setUpload({ id: task.id, name: displayAccount ? `${task.name} → ${displayAccount}` : task.name, progress: 0, status: 'paused', error: task.error });
      window.setTimeout(() => { void runTask(task, queryClient, setUpload); }, 750);
      return false;
    }
    if (error?.response?.status === 404 && error?.response?.data?.error === 'TARGET_NOT_FOUND' && task.targetId) {
      if (useUI.getState().uploadTarget === task.targetId) useUI.getState().setUploadTarget('');
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      await removeUploadTask(task.id).catch(() => {});
      setUpload({
        id: task.id,
        name: task.name,
        progress: lastProgress,
        status: 'error',
        error: 'La cuenta de destino dejó de estar disponible. El archivo no se envió; elige otra cuenta y vuelve a seleccionarlo.',
      });
      return false;
    }
    const message = errorMessage(error);
    const state = isTemporaryFailure(error) ? 'paused' : 'error';
    if (state === 'paused') {
      const delay = retryDelayMs(error, task.retryAttempts || 0);
      task.retryAt = Date.now() + delay;
      task.retryAttempts = (task.retryAttempts || 0) + 1;
      task.state = state;
      task.error = isQuotaRetry(error)
        ? `${message} Se reintentará automáticamente tras la espera indicada por el proveedor.`
        : `${message} Se reintentará automáticamente.`;
      scheduleAt = task.retryAt;
      await persistUploadTask(task);
      setUpload({ id: task.id, name: displayName(), progress: lastProgress, status: state, error: task.error, retryAt: task.retryAt });
    } else {
      await setTaskState(state, message);
      setUpload({ id: task.id, name: displayName(), progress: lastProgress, status: state, error: message });
    }
    return false;
  } finally {
    activeTasks.delete(task.id);
    activeControllers.delete(task.id);
    if ((task.state === 'paused' || task.state === 'error') && task.sessionId) {
      activeSessions.set(task.id, task.sessionId);
    } else {
      activeSessions.delete(task.id);
    }
    if (scheduleAt && !cancelledBeforeStart.has(task.id)) {
      scheduleUploadRetry(task, scheduleAt, queryClient, setUpload);
    }
  }
}

function scheduleUploadRetry(
  task: PersistedUpload,
  retryAt: number,
  queryClient: ReturnType<typeof useQueryClient>,
  setUpload: Parameters<typeof runTask>[2],
) {
  const existing = retryTimers.get(task.id);
  if (existing) window.clearTimeout(existing);
  const timer = window.setTimeout(() => {
    retryTimers.delete(task.id);
    if (cancelledBeforeStart.has(task.id)) return;
    task.retryAt = undefined;
    task.state = 'queued';
    task.error = undefined;
    void persistUploadTask(task).finally(() => { void runTask(task, queryClient, setUpload); });
  }, Math.max(0, retryAt - Date.now()));
  retryTimers.set(task.id, timer);
}

export async function cancelUploadTask(id: string): Promise<void> {
  const timer = retryTimers.get(id);
  if (timer) window.clearTimeout(timer);
  retryTimers.delete(id);
  const upload = useUI.getState().uploads.find(item => item.id === id);
  const controller = activeControllers.get(id);
  const sessionId = activeSessions.get(id);
  if (!controller && (upload?.status === 'uploading' || upload?.status === 'queued')) cancelledBeforeStart.add(id);
  controller?.abort();
  useUI.getState().removeUpload(id);
  void removeUploadTask(id).catch(() => {});
  if (sessionId && !controller) {
    void api.delete(`/uploads/${sessionId}`, { timeout: CONTROL_REQUEST_TIMEOUT_MS }).catch(() => {});
  }
}

async function runInBatches(
  tasks: PersistedUpload[],
  queryClient: ReturnType<typeof useQueryClient>,
  setUpload: Parameters<typeof runTask>[2],
) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      await runTask(task, queryClient, setUpload);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, worker));
}

export function useUpload() {
  const queryClient = useQueryClient();
  const setUpload = useUI(state => state.setUpload);

  return async (input: UploadInput, basePath = '/', targetOverride?: string | null) => {
    // Snapshot FileList before yielding to an async generator. Native pickers can
    // clear or invalidate their FileList as soon as the dialog closes.
    const directItems = isAsyncIterable(input)
      ? null
      : Array.isArray(input) && input.length && 'file' in (input[0] as any)
        ? input as UploadItem[]
        : fromFileList(input as FileList | File[]);
    const target = targetOverride === null
      ? undefined
      : targetOverride ?? (useUI.getState().uploadTarget || undefined);
    const batch = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const createTask = ({ file, dir }: UploadItem): PersistedUpload => {
      const label = dir ? `${dir}/${file.name}` : file.name;
      return {
        id: `${label}-${file.size}-${batch}`,
        name: label,
        file,
        dir,
        basePath,
        targetId: target,
        batch,
        completedParts: [],
        state: 'queued',
        createdAt: Date.now(),
      };
    };

    if (directItems) {
      const tasks = directItems.map(createTask);
      const outcomes: boolean[] = [];
      for (const task of tasks) {
        setUpload({
          id: task.id,
          name: task.name,
          progress: 0,
          status: 'queued',
          sizeBytes: task.file.size,
          batchId: batch,
          batchScanning: false,
        });
      }
      let cursor = 0;
      const worker = async () => {
        while (cursor < tasks.length) {
          const index = cursor++;
          const task = tasks[index];
          try {
            await persistUploadTask(task);
          } catch {
            // Continue this live upload if local storage is unavailable.
          }
          outcomes[index] = await runTask(task, queryClient, setUpload);
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, worker));
      invalidateFiles(queryClient);
      return outcomes;
    }

    const iterator = (input as AsyncIterable<UploadItem>)[Symbol.asyncIterator]();
    const tasks: PersistedUpload[] = [];
    const outcomes: boolean[] = [];
    let nextIndex = 0;
    let discoveryComplete = false;
    const worker = async () => {
      while (true) {
        const next = await iterator.next();
        if (next.done) {
          if (!discoveryComplete) {
            discoveryComplete = true;
            useUI.getState().updateUploadBatch(batch, false);
          }
          return;
        }
        const task = createTask(next.value);
        const index = nextIndex++;
        tasks.push(task);
        // Surface discovered files without implying that a streamed folder total is known.
        setUpload({
          id: task.id,
          name: task.name,
          progress: 0,
          status: 'queued',
          sizeBytes: task.file.size,
          batchId: batch,
          batchScanning: true,
        });
        try {
          await persistUploadTask(task);
        } catch {
          // Continue this live upload if persistent storage is unavailable; UI still reports progress.
        }
        outcomes[index] = await runTask(task, queryClient, setUpload);
      }
    };
    try {
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    } finally {
      if (!discoveryComplete) useUI.getState().updateUploadBatch(batch, false);
    }
    invalidateFiles(queryClient);
    return outcomes;
  };
}

export function useResumePendingUploads() {
  const queryClient = useQueryClient();
  const setUpload = useUI(state => state.setUpload);
  useEffect(() => {
    let mounted = true;
    const hydrateQueue = async () => {
      try {
        let tasks = await listUploadTasks();
        const migrationKey = 'hypercloud-upload-queue-cleanup-v2';
        if (!localStorage.getItem(migrationKey)) {
          const abandoned = tasks.filter(task => task.file.size > MAX_PERSISTED_FILE_SIZE || (task.completedParts.length === 0 && !(task.mode === 'direct' && (task.directOffset || 0) > 0)));
          for (const task of abandoned) {
            if (task.sessionId) await api.delete(`/uploads/${task.sessionId}`, { timeout: CONTROL_REQUEST_TIMEOUT_MS }).catch(() => {});
            await removeUploadTask(task.id).catch(() => {});
            useUI.getState().removeUpload(task.id);
          }
          try { localStorage.setItem(migrationKey, '1'); } catch {}
          tasks = tasks.filter(task => !abandoned.some(item => item.id === task.id));
        }
        if (!mounted) return;
        for (const task of tasks) {
          const bytesDone = task.mode === 'direct'
            ? Math.max(0, task.directOffset || 0)
            : task.completedParts.reduce((sum, part) => sum + Math.min(task.partSize || 8 * 1024 * 1024, Math.max(0, task.file.size - (part - 1) * (task.partSize || 8 * 1024 * 1024))), 0);
          const progress = task.file.size ? Math.min(99, Math.round(bytesDone * 10000 / task.file.size) / 100) : 0;
          task.state = 'paused';
          await persistUploadTask(task);
          const retryAt = task.retryAt;
          setUpload({
            id: task.id,
            name: task.name,
            progress,
            status: 'paused',
            error: task.error || 'Carga pausada. Reanúdala manualmente cuando quieras.',
            retryAt,
            sizeBytes: task.file.size,
            batchId: task.batch,
            batchScanning: false,
          });
          if (retryAt && retryAt > Date.now()) scheduleUploadRetry(task, retryAt, queryClient, setUpload);
          else if (retryAt && retryAt <= Date.now()) {
            task.retryAt = undefined;
            task.state = 'queued';
            task.error = undefined;
            await persistUploadTask(task);
            void runTask(task, queryClient, setUpload);
          }
        }
      } catch {
        // Local browser storage may be disabled; ongoing uploads still work in the active session.
      }
    };
    void hydrateQueue();
    const onManualResume = async () => {
      try {
        const tasks = (await listUploadTasks()).filter(task =>
          (task.state === 'queued' || task.state === 'paused' || task.state === 'error')
          && (!task.retryAt || task.retryAt <= Date.now()),
        );
        if (mounted && tasks.length) await runInBatches(tasks, queryClient, setUpload);
      } catch {}
    };
    window.addEventListener('hypercloud-resume-uploads', onManualResume);
    return () => {
      mounted = false;
      window.removeEventListener('hypercloud-resume-uploads', onManualResume);
    };
  }, [queryClient, setUpload]);
}
