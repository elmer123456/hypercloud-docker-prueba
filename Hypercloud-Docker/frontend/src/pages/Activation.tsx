import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Cloud, KeyRound, LockKeyhole, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import { api } from '../services/api';
import { BrandMark } from '../components/BrandMark';

const examples = [
  ['Nube unificada', 'Tus archivos y cuentas en un único espacio'],
  ['Grabadora', 'Audio, cámara y pantalla en tus dispositivos'],
  ['Accesos + 2FA', 'Tus datos sensibles protegidos con PIN'],
];

export function ActivationPage() {
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activationToken = sessionStorage.getItem('hypercloud-activation-token');

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    if (!activationToken) {
      setError('La sesión de activación venció. Inicia sesión de nuevo.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/auth/activate', { activationToken, code: code.trim() });
      sessionStorage.removeItem('hypercloud-activation-token');
      localStorage.setItem('token', data.token);
      nav('/files', { replace: true });
    } catch (e: any) {
      const reason = e?.response?.data?.error;
      setError(reason === 'INVALID_ACTIVATION_CODE'
        ? 'El código no es válido, venció o ya alcanzó su límite de usos.'
        : reason === 'ACTIVATION_SESSION_EXPIRED'
          ? 'La sesión venció. Vuelve a iniciar sesión.'
          : 'No se pudo activar la cuenta. Inténtalo otra vez.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden p-4 sm:p-8">
      <div className="pointer-events-none absolute inset-0 opacity-50" aria-hidden="true">
        <div className="absolute left-1/2 top-1/2 grid w-[min(900px,95vw)] -translate-x-1/2 -translate-y-1/2 grid-cols-1 gap-3 blur-md sm:grid-cols-3">
          {examples.map(([title, text]) => <div key={title} className="glass rounded-2xl p-5"><Cloud className="mb-3 text-vault-primary"/><b>{title}</b><p className="mt-2 text-xs text-vault-muted">{text}</p></div>)}
        </div>
      </div>
      <motion.section initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="glass relative z-10 w-full max-w-lg rounded-3xl p-6 shadow-2xl sm:p-8">
        <div className="mb-5 flex items-center gap-3">
          <BrandMark className="h-12 w-12 rounded-2xl"/>
          <div><div className="text-xl font-black text-vault-primary">Hypercloud</div><div className="text-xs text-vault-muted">Activación de cuenta</div></div>
        </div>
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-vault-primary/20 bg-vault-primary/[.07] p-4">
          <LockKeyhole className="mt-0.5 shrink-0 text-vault-primary"/>
          <div><b className="flex items-center gap-2">Activa tu acceso<Sparkles size={14} className="text-vault-primary"/></b><p className="mt-1 text-sm text-vault-muted">Tu cuenta está creada. Para desbloquear los servicios de Hypercloud, introduce un código de activación proporcionado por el administrador.</p></div>
        </div>
        <form onSubmit={activate} className="space-y-3">
          <label className="block text-sm font-semibold">Código de activación
            <input autoComplete="one-time-code" required minLength={8} maxLength={48} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="HC-XXXX-XXXX-…" className="focus-neon mt-1 w-full rounded-xl border border-white/10 bg-black/50 p-3 font-mono tracking-wider"/>
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button disabled={busy || !activationToken} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary px-4 py-3 font-bold text-black disabled:opacity-50">
            {busy ? <span className="animate-spin">◌</span> : <Check size={18}/>}
            {busy ? 'Verificando…' : 'Activar Hypercloud'}
          </button>
        </form>
        <p className="mt-4 flex items-center gap-2 text-xs text-vault-muted"><KeyRound size={14}/>El código se consume de forma segura y no se muestra de nuevo.</p>
        {!activationToken && <button onClick={() => nav('/login', { replace: true })} className="mt-4 text-sm text-vault-primary underline">Volver a iniciar sesión</button>}
      </motion.section>
    </main>
  );
}