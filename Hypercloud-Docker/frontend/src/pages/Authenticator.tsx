import { useEffect, useState, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { Camera, Check, Copy, LockKeyhole, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { api, getWithStartupRetry } from '../services/api';
import { decryptVaultSecret, emptyVaultSecret, encryptVaultSecret, generateTotp, totpRemaining, validTotpInput, type VaultSecret } from '../lib/vaultCrypto';
import { usePinAccess } from '../components/PinProtected';

type Token = { id: string; serviceName: string; accountLabel: string; createdAt: string; updatedAt: string };
type TokenSecret = { totpSecret: string };
type Form = { serviceName: string; accountLabel: string; totpSecret: string };
const EMPTY_TOKENS: Token[] = [];
const emptyForm = (): Form => ({ serviceName: '', accountLabel: '', totpSecret: '' });
const input = 'focus-neon w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white';
const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); } catch { alert('No se pudo copiar. Comprueba los permisos del navegador.'); } };

function TotpCode({ secret }: { secret: string }) {
  const [now, setNow] = useState(Date.now());
  const [code, setCode] = useState('······');
  const [copied, setCopied] = useState(false);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => { let alive = true; generateTotp(secret, now).then(v => { if (alive) setCode(v); }).catch(() => { if (alive) setCode('------'); }); return () => { alive = false; }; }, [secret, Math.floor(now / 1000)]);
  let left = 0; try { left = totpRemaining(secret, now); } catch { /* invalid seeds are caught on save */ }
  const split = Math.ceil(code.length / 2);
  return <button type="button" onClick={async () => { await copy(code.replace(/\D/g, '')); setCopied(true); window.setTimeout(() => setCopied(false), 1200); }} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-vault-primary/25 bg-vault-primary/5 px-3 font-mono text-xl tracking-[.18em] text-vault-primary" aria-label="Copiar código TOTP"><span>{code.slice(0, split)} {code.slice(split)}</span><span className="flex items-center gap-2 text-xs tracking-normal text-vault-muted">{left}s {copied ? <Check size={15}/> : <Copy size={15}/>}</span></button>;
}

export function AuthenticatorPage() {
  const qc = useQueryClient();
  const pinAccess = usePinAccess();
  const tokensQ = useQuery({ queryKey: ['authenticator-tokens'], queryFn: async ({ signal }) => (await getWithStartupRetry('/authenticator/tokens', signal)).data as Token[], retry: false });
  const key = pinAccess.vaultKey;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, TokenSecret>>({});
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Token | null>(null);
  const [form, setForm] = useState<Form>(emptyForm());
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const scanTimer = useRef<number | null>(null);
  // Keep the fallback stable: a fresh [] here retriggered secret-loading effects
  // on every render while the request was pending, freezing the tab.
  const tokens = tokensQ.data ?? EMPTY_TOKENS;

  function stopScanner() {
    if (scanTimer.current !== null) window.clearInterval(scanTimer.current);
    scanTimer.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    setScanning(false);
  }
  useEffect(() => () => { if (scanTimer.current !== null) window.clearInterval(scanTimer.current); stream.current?.getTracks().forEach(track => track.stop()); }, []);
  async function startScanner() {
    setError('');
    const Detector = (window as any).BarcodeDetector;
    if (!Detector) { setError('Este navegador no permite escanear QR desde la página. Pega el secreto o el enlace otpauth:// manualmente.'); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setError('La cámara no está disponible; pega el secreto manualmente.'); return; }
    try {
      const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      stream.current = camera; setScanning(true);
      window.setTimeout(async () => {
        if (!video.current || !stream.current) return;
        video.current.srcObject = stream.current;
        try { await video.current.play(); } catch { /* The user can tap play on browsers that require it. */ }
        const detector = new Detector({ formats: ['qr_code'] });
        scanTimer.current = window.setInterval(async () => {
          if (!video.current || !stream.current) return;
          try {
            const results = await detector.detect(video.current);
            const value = results?.[0]?.rawValue;
            if (value) {
              if (!validTotpInput(value)) { setError('El QR no parece una configuración TOTP compatible.'); return; }
              setForm(current => ({ ...current, totpSecret: value }));
              setError('Código QR leído. Revisa el servicio y la cuenta antes de guardar.');
              stopScanner();
            }
          } catch { /* Keep scanning; camera frames can fail briefly. */ }
        }, 450);
      }, 200);
    } catch { setError('No se pudo abrir la cámara. Comprueba el permiso del navegador o ingresa la clave manualmente.'); stopScanner(); }
  }
  useEffect(() => {
    let active = true;
    if (!key || !tokensQ.isSuccess) { setSecrets({}); return; }
    const load = async () => {
      const records: Record<string, TokenSecret> = {};
      await Promise.all(tokens.map(async token => {
        try {
          const { data } = await api.get(`/authenticator/tokens/${token.id}/secret`);
          const secret = await decryptVaultSecret(key, data.encryptedPayload);
          records[token.id] = { totpSecret: secret.totpSecret };
        } catch { /* Keep other valid authenticator entries available. */ }
      }));
      if (active) setSecrets(records);
    };
    void load();
    return () => { active = false; };
  }, [key, tokens, tokensQ.isSuccess]);
  useEffect(() => {
    if (!key) return;
    let timer = 0;
    const reset = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { pinAccess.relock(); setSecrets({}); setModal(false); setForm(emptyForm()); stopScanner(); }, 5 * 60 * 1000); };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach(name => window.addEventListener(name, reset, { passive: true })); reset();
    return () => { window.clearTimeout(timer); events.forEach(name => window.removeEventListener(name, reset)); };
  }, [key, pinAccess]);
  function openNew() { setEditing(null); setForm(emptyForm()); setError(''); setModal(true); }
  function openEdit(token: Token) { setEditing(token); setForm({ serviceName: token.serviceName, accountLabel: token.accountLabel, totpSecret: secrets[token.id]?.totpSecret || '' }); setError(''); setModal(true); }
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!key) return;
    if (!validTotpInput(form.totpSecret)) { setError('Pega una semilla Base32, una URI otpauth://totp o escanea un QR TOTP.'); return; }
    setBusy(true); setError('');
    try {
      const secret: VaultSecret = { ...emptyVaultSecret(), totpSecret: form.totpSecret.trim() };
      const encryptedPayload = await encryptVaultSecret(key, secret);
      const payload = { serviceName: form.serviceName.trim(), accountLabel: form.accountLabel.trim(), encryptedPayload };
      let id = editing?.id;
      if (editing) await api.put(`/authenticator/tokens/${editing.id}`, payload);
      else { const { data } = await api.post('/authenticator/tokens', payload); id = data.id; }
      if (id) setSecrets(current => ({ ...current, [id!]: { totpSecret: form.totpSecret.trim() } }));
      stopScanner(); setModal(false); setForm(emptyForm()); await qc.invalidateQueries({ queryKey: ['authenticator-tokens'] });
    } catch (e: any) { setError(e?.response?.data?.message || 'No se pudo guardar el código.'); }
    finally { setBusy(false); }
  }
  async function remove(token: Token) {
    if (!confirm(`¿Eliminar el código 2FA de ${token.serviceName} · ${token.accountLabel}?`)) return;
    await api.delete(`/authenticator/tokens/${token.id}`); setSecrets(current => { const next = { ...current }; delete next[token.id]; return next; }); await qc.invalidateQueries({ queryKey: ['authenticator-tokens'] });
  }
  function lock() { pinAccess.relock(); setSecrets({}); setModal(false); stopScanner(); }

  if (tokensQ.isLoading) return <div role="status" className="glass rounded-2xl p-6 text-sm text-vault-muted"><span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/20 border-t-vault-primary align-[-2px]"/>Conectando con el servicio. Si se está activando, puede tardar un minuto; tus códigos no se modificarán.</div>;
  if (tokensQ.isError) return (
    <section role="alert" className="glass rounded-2xl border-red-400/20 p-6">
      <h2 className="font-bold text-red-200">No se pudieron cargar los códigos 2FA</h2>
      <p className="mt-2 text-sm text-vault-muted">La conexión tardó demasiado o el servicio no respondió. Tus códigos no se modificaron.</p>
      <button type="button" onClick={() => void tokensQ.refetch()} className="mt-4 rounded-xl border border-white/10 px-4 py-2 text-sm hover:border-vault-primary">Reintentar</button>
    </section>
  );
  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-black"><ShieldCheck className="text-vault-primary"/>Autenticador 2FA</h1><p className="mt-1 max-w-2xl text-sm text-vault-muted">Códigos TOTP de un solo uso que se actualizan en tiempo real, como en una aplicación autenticadora.</p></div>{key&&<div className="flex flex-wrap gap-2"><button onClick={lock} className="flex min-h-10 items-center gap-2 rounded-xl border border-white/10 px-3 text-sm hover:border-vault-primary"><LockKeyhole size={16}/>Bloquear</button></div>}</header>
    {!key && <section className="glass rounded-2xl p-5 sm:p-6"><div className="flex items-start gap-3"><div className="rounded-xl bg-vault-primary/10 p-3 text-vault-primary"><LockKeyhole/></div><div><h2 className="text-lg font-bold">Autenticador bloqueado</h2><p className="mt-1 text-sm text-vault-muted">Vuelve a introducir tu PIN para acceder a Accesos + 2FA.</p><button onClick={lock} className="mt-3 min-h-10 rounded-xl border border-white/10 px-4 text-sm hover:border-vault-primary">Bloquear y volver al PIN</button></div></div></section>}
    {key && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-vault-muted">Códigos calculados en este dispositivo; bloqueo automático en 5 minutos de inactividad.</p><button onClick={openNew} className="flex min-h-11 items-center gap-2 rounded-xl bg-vault-primary px-4 font-bold text-black"><Plus size={17}/>Añadir código</button></div>}
    {key && tokens.length === 0 && <section className="glass rounded-2xl p-8 text-center"><ShieldCheck className="mx-auto text-vault-primary"/><h2 className="mt-3 font-bold">Tu autenticador está listo</h2><p className="mt-1 text-sm text-vault-muted">Escanea el QR de configuración 2FA de un servicio o pega su clave TOTP. No compartas esa clave con nadie.</p><button onClick={openNew} className="mt-4 rounded-xl bg-vault-primary px-4 py-2 font-bold text-black">Añadir primer código</button></section>}
    {key && tokens.length > 0 && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{tokens.map(token => <article key={token.id} className="glass rounded-2xl p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-xs text-vault-primary">{token.serviceName}</p><h2 className="mt-1 truncate font-bold">{token.accountLabel}</h2></div><div className="flex gap-1"><button onClick={() => openEdit(token)} aria-label={`Editar ${token.serviceName}`} className="rounded-lg p-2 text-vault-muted hover:text-vault-primary"><Pencil size={16}/></button><button onClick={() => void remove(token)} aria-label={`Eliminar ${token.serviceName}`} className="rounded-lg p-2 text-vault-muted hover:text-red-300"><Trash2 size={16}/></button></div></div>{secrets[token.id]?.totpSecret ? <div className="mt-4"><TotpCode secret={secrets[token.id].totpSecret}/><p className="mt-2 text-[11px] text-vault-muted">TOTP · copiar el código antes de que termine la cuenta regresiva</p></div> : <p className="mt-4 text-xs text-amber-200">No se pudo descifrar este código con la clave de bóveda.</p>}</article>)}</section>}
    <Dialog open={modal} onClose={() => { stopScanner(); setModal(false); }} className="relative z-50"><div className="fixed inset-0 bg-black/80"/><div className="fixed inset-0 grid place-items-center overflow-y-auto p-4"><DialogPanel className="glass my-4 max-h-[95vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6"><div className="flex items-center justify-between"><DialogTitle className="text-xl font-bold">{editing ? 'Editar código' : 'Añadir código 2FA'}</DialogTitle><button onClick={() => { stopScanner(); setModal(false); }} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted"><X size={18}/></button></div><form onSubmit={save} className="mt-4 space-y-3"><div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs text-vault-muted">Servicio<input required maxLength={100} value={form.serviceName} onChange={e => setForm(f => ({ ...f, serviceName: e.target.value }))} placeholder="GitHub" className={`${input} mt-1`}/></label><label className="block text-xs text-vault-muted">Cuenta<input required maxLength={150} value={form.accountLabel} onChange={e => setForm(f => ({ ...f, accountLabel: e.target.value }))} placeholder="correo o nombre de usuario" className={`${input} mt-1`}/></label></div><label className="block text-xs text-vault-muted">Semilla TOTP o enlace otpauth<input required maxLength={1000} autoComplete="off" value={form.totpSecret} onChange={e => setForm(f => ({ ...f, totpSecret: e.target.value }))} placeholder="Pega la clave Base32 o otpauth://totp/…" className={`${input} mt-1 font-mono`}/></label><button type="button" onClick={() => void startScanner()} className="flex min-h-10 items-center gap-2 rounded-xl border border-white/10 px-3 text-sm hover:border-vault-primary"><Camera size={16}/>Escanear QR con cámara</button>{scanning&&<div className="overflow-hidden rounded-xl border border-vault-primary/30"><video ref={video} playsInline muted className="max-h-64 w-full bg-black object-contain"/><button type="button" onClick={stopScanner} className="w-full border-t border-white/10 p-2 text-xs">Detener cámara</button></div>}{error && <p className="text-sm text-red-300">{error}</p>}<p className="text-[11px] text-vault-muted">La app cifra la semilla antes de guardarla. El QR no se conserva; la cámara se detiene al leerlo.</p><button disabled={busy || !key} className="flex min-h-11 w-full items-center justify-center rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">{busy ? 'Cifrando y guardando…' : 'Guardar código'}</button></form></DialogPanel></div></Dialog>

  </div>;
}
