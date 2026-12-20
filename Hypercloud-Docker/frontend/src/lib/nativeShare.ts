import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

type ShareableFile = {
  downloadLink?: string;
  contentUrl?: string;
  fileName: string;
  mimeType?: string | null;
};

const CHUNK_SIZE = 512 * 1024;

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32 * 1024) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32 * 1024));
  }
  return btoa(binary);
}

function safeFileName(name: string) {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').trim().slice(0, 180);
  return cleaned || 'hypercloud-file';
}

async function writeBlobToCache(url: string, fileName: string, onProgress?: (loaded: number, total: number) => void) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar el archivo (${response.status}).`);
  if (!response.body) throw new Error('El dispositivo no permite preparar este archivo para compartir.');

  const total = Number(response.headers.get('content-length')) || 0;
  const path = `hypercloud-share/${Date.now()}-${safeFileName(fileName)}`;
  const reader = response.body.getReader();
  let pending = new Uint8Array(0);
  let loaded = 0;
  let initialized = false;

  const append = async (chunk: Uint8Array) => {
    const data = base64(chunk);
    if (!initialized) {
      await Filesystem.writeFile({ path, data, directory: Directory.Cache, recursive: true });
      initialized = true;
    } else {
      await Filesystem.appendFile({ path, data, directory: Directory.Cache });
    }
  };

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      if (!result.value?.length) continue;
      loaded += result.value.length;
      onProgress?.(loaded, total);

      const combined = new Uint8Array(pending.length + result.value.length);
      combined.set(pending);
      combined.set(result.value, pending.length);
      let offset = 0;
      while (combined.length - offset >= CHUNK_SIZE) {
        await append(combined.subarray(offset, offset + CHUNK_SIZE));
        offset += CHUNK_SIZE;
      }
      pending = combined.slice(offset);
    }
    if (pending.length) await append(pending);
    if (!initialized) throw new Error('El archivo está vacío.');
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    return { path, uri };
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (initialized) await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function shareFileWithDevice(
  file: ShareableFile,
  onProgress?: (loaded: number, total: number) => void,
) {
  const url = file.downloadLink || file.contentUrl;
  if (!url) throw new Error('No hay un enlace disponible para este archivo.');

  if (Capacitor.isNativePlatform()) {
    const cached = await writeBlobToCache(url, file.fileName, onProgress);
    try {
      await Share.share({
        title: file.fileName,
        files: [cached.uri],
        dialogTitle: 'Compartir con otra app',
      });
    } finally {
      await Filesystem.deleteFile({ path: cached.path, directory: Directory.Cache }).catch(() => {});
    }
    return 'shared';
  }

  if (navigator.share) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`No se pudo descargar el archivo (${response.status}).`);
    const blob = await response.blob();
    const attachment = new File([blob], safeFileName(file.fileName), {
      type: blob.type || file.mimeType || 'application/octet-stream',
    });
    if (navigator.canShare?.({ files: [attachment] })) {
      await navigator.share({ title: file.fileName, files: [attachment] });
      return 'shared';
    }
    await navigator.share({
      title: file.fileName,
      text: 'Enlace temporal de Hypercloud (válido hasta 6 horas).',
      url,
    });
    return 'link';
  }

  await navigator.clipboard.writeText(url);
  return 'copied';
}