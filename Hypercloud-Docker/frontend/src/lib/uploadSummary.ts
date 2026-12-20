export type UploadSummaryItem = {
  status: 'queued' | 'uploading' | 'paused' | 'done' | 'error';
  progress: number;
  phase?: 'preparing' | 'sending' | 'finalizing';
  sizeBytes?: number;
  batchScanning?: boolean;
};

export function summarizeUploads(items: UploadSummaryItem[]) {
  const summary = {
    total: items.length,
    uploading: 0,
    queued: 0,
    paused: 0,
    done: 0,
    error: 0,
    finalizing: 0,
    scanning: false,
    remaining: 0,
    remainingTransferBytes: 0,
    hasUnknownRemainingSize: false,
  };

  for (const item of items) {
    summary.scanning ||= item.batchScanning === true;
    if (item.status === 'uploading') summary.uploading += 1;
    else if (item.status === 'queued') summary.queued += 1;
    else if (item.status === 'paused') summary.paused += 1;
    else if (item.status === 'done') summary.done += 1;
    else if (item.status === 'error') summary.error += 1;

    if (item.status === 'uploading' && item.phase === 'finalizing') {
      summary.finalizing += 1;
    }

    if (item.status === 'done') continue;
    summary.remaining += 1;

    if (item.status === 'error' || item.phase === 'finalizing') continue;
    if (!Number.isFinite(item.sizeBytes) || item.sizeBytes! < 0) {
      summary.hasUnknownRemainingSize = true;
      continue;
    }

    const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
    summary.remainingTransferBytes += item.sizeBytes! * (1 - progress / 100);
  }

  return summary;
}

export function uploadedBytesSoFar(items: UploadSummaryItem[]): number {
  return items.reduce((total, item) => {
    if (!Number.isFinite(item.sizeBytes) || item.sizeBytes! < 0) return total;
    if (item.status === 'done' || (item.status === 'uploading' && item.phase === 'finalizing')) {
      return total + item.sizeBytes!;
    }
    const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
    return total + item.sizeBytes! * progress / 100;
  }, 0);
}

export function estimateRemainingSeconds(bytesRemaining: number, bytesPerSecond: number | null): number | null {
  if (!Number.isFinite(bytesRemaining) || bytesRemaining <= 0) return null;
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond === null || bytesPerSecond <= 0) return null;
  return Math.ceil(bytesRemaining / bytesPerSecond);
}

export function formatEta(seconds: number): string {
  const safeSeconds = Math.max(1, Math.ceil(seconds));
  if (safeSeconds < 60) return `≈ ${safeSeconds} s`;
  if (safeSeconds < 3600) {
    const minutes = Math.floor(safeSeconds / 60);
    const remainder = safeSeconds % 60;
    return remainder ? `≈ ${minutes} min ${remainder} s` : `≈ ${minutes} min`;
  }
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  return minutes ? `≈ ${hours} h ${minutes} min` : `≈ ${hours} h`;
}