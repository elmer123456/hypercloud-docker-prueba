import { useEffect, useState } from 'react';
import { useUI } from '../store';
import { X, CheckCircle2, AlertCircle, Loader2, RotateCw, Clock3 } from 'lucide-react';
import { cancelUploadTask } from '../hooks/useUpload';
import {
  estimateRemainingSeconds,
  formatEta,
  summarizeUploads,
  uploadedBytesSoFar,
} from '../lib/uploadSummary';

export function UploadPanel() {
  const uploads = useUI(state => state.uploads);
  const clear = useUI(state => state.clearUploads);
  const [bytesPerSecond, setBytesPerSecond] = useState<number | null>(null);
  const summary = summarizeUploads(uploads);
  const hasSending = uploads.some(upload => upload.status === 'uploading' && upload.phase === 'sending');
  const visibleUploads = uploads.slice(-100);
  const etaSeconds = summary.hasUnknownRemainingSize
    ? null
    : estimateRemainingSeconds(summary.remainingTransferBytes, bytesPerSecond);

  useEffect(() => {
    if (!hasSending) {
      setBytesPerSecond(null);
      return;
    }

    let samples: { at: number; bytes: number }[] = [];
    const sample = () => {
      const now = Date.now();
      const bytes = uploadedBytesSoFar(useUI.getState().uploads);
      samples.push({ at: now, bytes });
      samples = samples.filter(point => point.at >= now - 12_000);
      const first = samples[0];
      if (!first || now - first.at < 5_000 || bytes <= first.bytes) {
        setBytesPerSecond(null);
        return;
      }
      const speed = (bytes - first.bytes) / ((now - first.at) / 1_000);
      setBytesPerSecond(Number.isFinite(speed) && speed > 0 ? speed : null);
    };

    sample();
    const timer = window.setInterval(sample, 2_000);
    return () => window.clearInterval(timer);
  }, [hasSending]);

  if (!uploads.length) return null;
  const hasPaused = uploads.some(upload => upload.status === 'paused' || upload.status === 'error');
  const countSummary = summary.scanning
    ? `Subiendo ${summary.uploading} · en cola ${summary.queued} · faltan al menos ${summary.remaining} archivos detectados`
    : `Subiendo ${summary.uploading} · en cola ${summary.queued} · faltan ${summary.remaining} de ${summary.total}`;

  return (
    <section aria-label="Estado de las subidas" className="glass fixed bottom-4 right-4 z-40 w-[min(24rem,calc(100vw-2rem))] rounded-2xl p-3 shadow-2xl">
      <div className="mb-2 flex items-center justify-between gap-2">
        <b>Subidas</b>
        <div className="flex items-center gap-1">
          {hasPaused && <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('hypercloud-resume-uploads'))}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-vault-primary hover:bg-white/5"
          ><RotateCw size={14}/>Reanudar</button>}
          <button type="button" onClick={clear} aria-label="Cerrar subidas" className="rounded-lg p-2 hover:bg-white/5"><X size={16}/></button>
        </div>
      </div>

      <p role="status" aria-live="polite" className="mb-2 text-xs leading-5 text-vault-muted">
        {countSummary}
        {summary.done > 0 && ` · listos ${summary.done}`}
        {summary.error > 0 && ` · requieren revisión ${summary.error}`}
        {summary.scanning && ' · la carpeta aún se está explorando'}
      </p>

      {hasSending && etaSeconds !== null && <p className="mb-2 text-xs text-vault-muted">
        Transferencia restante: {formatEta(etaSeconds)} (aprox., según la velocidad medida).
      </p>}
      {hasSending && etaSeconds === null && <p className="mb-2 text-xs text-vault-muted">
        {summary.hasUnknownRemainingSize
          ? 'Tiempo aproximado no disponible: aún falta conocer el tamaño de algunos archivos.'
          : 'Calculando el tiempo aproximado a partir de la velocidad real de transferencia…'}
      </p>}
      {!hasSending && summary.finalizing > 0 && <p className="mb-2 text-xs text-vault-muted">
        Finalizando {summary.finalizing} archivo(s) en el proveedor; el tiempo de confirmación no se puede estimar.
      </p>}
      {!hasSending && summary.uploading === 0 && summary.queued > 0 && <p className="mb-2 text-xs text-vault-muted">
        En espera de turno; el tiempo se estimará cuando empiece la transferencia.
      </p>}

      <div className="max-h-64 space-y-3 overflow-auto">
        {visibleUploads.map(upload => (
          <article key={upload.id} className="text-sm">
            <div className="flex items-center gap-2">
              {upload.status === 'uploading'
                ? <Loader2 size={14} className="animate-spin text-vault-primary" aria-hidden="true"/>
                : upload.status === 'queued'
                  ? <Clock3 size={14} className="text-vault-muted" aria-hidden="true"/>
                  : upload.status === 'done'
                    ? <CheckCircle2 size={14} className="text-vault-primary" aria-hidden="true"/>
                    : <AlertCircle size={14} className="text-amber-300" aria-hidden="true"/>}
              <span className="min-w-0 flex-1 truncate">{upload.name}</span>
              <span className="text-xs text-vault-muted">
                {upload.status === 'queued'
                  ? 'En cola'
                  : upload.status === 'uploading'
                    ? upload.phase === 'finalizing'
                      ? 'Finalizando…'
                      : upload.progress > 0
                        ? `${upload.progress.toFixed(2)}%`
                        : upload.phase === 'sending' ? 'Subiendo…' : 'Preparando…'
                    : upload.status === 'done'
                      ? 'Listo'
                      : upload.status === 'paused' ? 'En pausa' : 'Revisar'}
              </span>
              <button
                type="button"
                onClick={() => void cancelUploadTask(upload.id)}
                aria-label={upload.status === 'uploading' || upload.status === 'queued' ? `Cancelar ${upload.name}` : `Quitar ${upload.name} de la cola`}
                title={upload.status === 'uploading' || upload.status === 'queued' ? 'Cancelar subida' : 'Quitar de la cola'}
                className="rounded-md p-1 text-vault-muted hover:bg-white/10 hover:text-white"
              ><X size={14}/></button>
            </div>
            {upload.status === 'uploading' && <div className="mt-1.5 h-1.5 rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={upload.progress} aria-label={`Subida de ${upload.name}`}><div className="h-full rounded-full bg-vault-primary transition-[width]" style={{ width: `${upload.progress}%` }}/></div>}
            {upload.error && <p className="mt-1 text-xs leading-5 text-amber-200/80">{upload.error}</p>}
            {upload.retryAt && upload.status === 'paused' && <p className="mt-1 text-xs text-vault-muted">Próximo intento: {new Date(upload.retryAt).toLocaleTimeString()}</p>}
          </article>
        ))}
      </div>
      {uploads.length > visibleUploads.length && <p className="mt-2 text-[10px] text-vault-muted">
        Mostrando los últimos {visibleUploads.length} archivos de la lista.
      </p>}
      <p className="mt-2 text-[10px] text-vault-muted">Hasta 2 archivos se envían en paralelo. Los de más de 512 MiB no se guardan en la cola local; mantén esta pestaña abierta hasta que terminen.</p>
    </section>
  );
}
