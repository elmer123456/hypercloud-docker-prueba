import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { errorMessage } from '../lib/format';
import { clearFastReadCache } from '../lib/fastReadCache';
import { BrandMark } from '../components/BrandMark';


const API_HEALTH_URL = new URL(
  '/health',
  new URL(import.meta.env.VITE_API_URL || 'http://localhost:4000/api', window.location.origin),
).toString();

// Render free instances can take about a minute to wake. Wait for the API's
// real health response before sending credentials; never retry the login POST.
async function waitForApiStartup() {
  const deadline = Date.now() + 120_000;
  let attempt = 0;

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), Math.min(20_000, remaining));
    let response: Response | null = null;

    try {
      response = await fetch(API_HEALTH_URL, { cache: 'no-store', signal: controller.signal });
    } catch {
      // A sleeping Render service may temporarily close the connection.
    } finally {
      window.clearTimeout(timeout);
    }

    if (response?.ok) {
      const health = await response.json().catch(() => null);
      if (health?.ok === true) return;
    } else if (response && response.status < 500 && response.status !== 408 && response.status !== 429) {
      throw new Error('No se pudo comprobar que el servidor de Hypercloud esté listo.');
    }

    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) break;
    const delay = Math.min(1_000 * (2 ** Math.min(attempt, 3)), 8_000, timeLeft);
    await new Promise(resolve => window.setTimeout(resolve, delay));
    attempt += 1;
  }

  throw new Error('El servidor de Hypercloud está tardando demasiado en despertar. Inténtalo de nuevo en un momento.');
}

export function Login() {
  const nav = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
   const [register, setRegister] = useState(() => location.pathname === '/signup');
const [useActivationCode, setUseActivationCode] = useState(false);
const [activationCode, setActivationCode] = useState('');
useEffect(() => setRegister(location.pathname === '/signup'), [location.pathname]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<{id:string;method:string;frequency:string;emailHint?:string}|null>(null);
  const [emailCode, setEmailCode] = useState('');
  const [totpCode, setTotpCode] = useState('');

  function deviceId() {
    let id = localStorage.getItem('hypercloud-device-id');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('hypercloud-device-id', id);
    }
    return id;
  }

  async function go(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      await waitForApiStartup();
      const { data } = await api.post(`/auth/${register ? 'register' : 'login'}`, {
        email: email.trim(),
         password,
...(register && useActivationCode ? { activationCode: activationCode.trim().toUpperCase() } : {}),
...(!register ? { deviceId: deviceId() } : {}),
      });
      sessionStorage.removeItem('hypercloud-pin-token');
       if (data.mfaRequired) {
setMfaChallenge({ id: data.challengeId, method: data.method, frequency: data.frequency, emailHint: data.emailHint });
setEmailCode('');
setTotpCode('');
} else if (register && data.token) {
clearFastReadCache();
localStorage.setItem('token', data.token);
setActivationCode('');
nav('/files', { replace: true });
} else if (register || data.activationRequired) {
sessionStorage.removeItem('hypercloud-activation-token');
nav('/planes?registro=1', { replace: true });
} else {
clearFastReadCache();
localStorage.setItem('token', data.token);
nav('/files');
}
    } catch (err) {
      const code = (err as any)?.response?.data?.error;
       setError(code === 'INVALID_ACTIVATION_CODE'
? 'Código inválido, vencido o ya utilizado.'
: code === 'ACCOUNT_SUSPENDED'
? 'Esta cuenta está temporalmente suspendida. Contacta al administrador.'
        : code === 'EMAIL_DELIVERY_UNAVAILABLE' || code === 'EMAIL_DELIVERY_NOT_CONFIGURED'
          ? 'La verificación por correo no está disponible. Contacta al administrador o configura el correo.'
        : errorMessage(err));
    }
    setBusy(false);
  }

  async function verifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallenge) return;
    setBusy(true);
    setError('');
    try {
      await waitForApiStartup();
      const { data } = await api.post('/auth/login/verify-mfa', {
        challengeId: mfaChallenge.id,
        deviceId: deviceId(),
        ...(mfaChallenge.method === 'email' || mfaChallenge.method === 'both' ? { emailCode } : {}),
        ...(mfaChallenge.method === 'totp' || mfaChallenge.method === 'both' ? { totpCode } : {}),
      });
      clearFastReadCache();
      localStorage.setItem('token', data.token);
      nav('/files');
    } catch (err: any) {
      const code = err?.response?.data?.error;
      setError(code === 'INVALID_EMAIL_CODE' ? 'El código enviado por correo no coincide.'
        : code === 'INVALID_TOTP_CODE' ? 'El código de tu autenticador no es válido o ya fue usado.'
        : code === 'MFA_CHALLENGE_EXPIRED' ? 'La solicitud venció. Inicia sesión de nuevo.'
        : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-5">
      <form onSubmit={mfaChallenge ? verifyMfa : go} className="glass w-full max-w-md rounded-3xl p-8">
        <div className="mb-5 flex items-center gap-3">
          <BrandMark className="h-14 w-14 shrink-0 rounded-2xl ring-1 ring-vault-primary/20" />
          <div className="text-2xl font-black text-vault-primary">HYPERCLOUD</div>
        </div>
        <p className="mb-6 text-sm text-vault-muted">
          {register
            ? 'Crea tu cuenta de Hypercloud: todas tus nubes en un solo lugar'
            : mfaChallenge ? 'Verificación adicional para proteger esta cuenta'
              : 'Inicia sesión en Hypercloud'}
        </p>
        {!mfaChallenge && <><input
          autoComplete="email"
          type="email"
          className="focus-neon mb-3 w-full rounded-xl bg-white/5 p-3"
          placeholder="Email"
          aria-label="Correo electrónico"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <input
          autoComplete={register ? 'new-password' : 'current-password'}
          className="focus-neon mb-3 w-full rounded-xl bg-white/5 p-3"
          type="password"
          placeholder="Contraseña (mín. 10)"
          aria-label="Contraseña"
          value={password}
          onChange={e => setPassword(e.target.value)}
         />
{register && useActivationCode && <label className="mb-3 block text-sm font-medium">Código de activación<input required autoComplete="off" maxLength={12} minLength={12} pattern="[A-Za-z0-9]{12}" value={activationCode} onChange={e => setActivationCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase())} placeholder="12 letras y números" className="focus-neon mt-1 w-full rounded-xl bg-white/5 p-3 font-mono uppercase"/></label>}
</>}
{mfaChallenge && <div className="space-y-3">
          {(mfaChallenge.method === 'email' || mfaChallenge.method === 'both') && <label className="block text-sm">Código enviado a {mfaChallenge.emailHint}<input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={emailCode} onChange={e => setEmailCode(e.target.value.replace(/\D/g, ''))} placeholder="Código de correo" className="focus-neon mt-1 w-full rounded-xl bg-white/5 p-3"/></label>}
          {(mfaChallenge.method === 'totp' || mfaChallenge.method === 'both') && <label className="block text-sm">Código de autenticador 2FA<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={totpCode} onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" className="focus-neon mt-1 w-full rounded-xl bg-white/5 p-3"/></label>}
          {mfaChallenge.frequency === 'new_device' && <p className="text-xs text-vault-muted">Al verificar, este dispositivo quedará confiable durante 365 días según tu preferencia.</p>}
          {mfaChallenge.frequency === 'remember_30_days' && <p className="text-xs text-vault-muted">Al verificar, este dispositivo quedará confiable durante 30 días según tu preferencia.</p>}
          {error && <p role="alert" className="text-sm text-vault-error">{error}</p>}
          <button disabled={busy} className="mt-3 w-full rounded-xl bg-vault-primary p-3 font-bold text-black disabled:opacity-50">{busy ? 'Verificando…' : 'Verificar e iniciar sesión'}</button>
          <button type="button" onClick={() => { setMfaChallenge(null); setError(''); setPassword(''); }} className="w-full text-sm text-vault-muted hover:text-white">Volver al inicio de sesión</button>
        </div>}
        {!mfaChallenge && error && <p role="alert" className="text-sm text-vault-error">{error}</p>}
        {!mfaChallenge && <button
          disabled={busy}
          className="mt-3 w-full rounded-xl bg-vault-primary p-3 font-bold text-black disabled:opacity-50"
        >
          {busy ? 'Conectando…' : register ? 'Crear cuenta' : 'Entrar'}
        </button>}
         {!mfaChallenge && register && <button type="button" onClick={() => { setUseActivationCode(v => !v); setActivationCode(''); setError(''); }} className="mt-4 w-full rounded-xl border border-vault-primary/30 p-3 text-sm font-semibold text-vault-primary hover:bg-vault-primary/10">{useActivationCode ? 'Crear cuenta con suscripción' : 'Crear con Código de activación'}</button>}
{!mfaChallenge && <button
type="button"
onClick={() => { const next = !register; setRegister(next); setUseActivationCode(false); setActivationCode(''); setError(''); setMfaChallenge(null); nav(next ? '/signup' : '/login', { replace: true }); }}
className="mt-4 w-full text-vault-muted hover:text-white"
>
{register ? 'Ya tengo cuenta' : 'Crear usuario'}
</button>}
        {!mfaChallenge && !register && <p className="mt-3 text-center text-xs text-vault-muted">La verificación 2FA se activa desde Configuración → Seguridad al iniciar sesión después de entrar a tu cuenta.</p>}
        <p className="mt-6 text-center text-xs text-vault-muted">
          Al continuar aceptas los <a href="/terms" className="underline">Términos</a> y la{' '}
          <a href="/privacy" className="underline">Política de privacidad</a>.
        </p>
      </form>
    </main>
  );
}