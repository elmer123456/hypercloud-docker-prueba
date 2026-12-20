import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, MailCheck, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { api } from '../services/api';

type MfaSettings = {
  emailHint: string;
  mode: 'none' | 'email' | 'totp' | 'both';
  frequency: 'every_login' | 'new_device' | 'remember_30_days';
  totpConfigured: boolean;
  emailDeliveryConfigured: boolean;
};

export function LoginSecuritySettings() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['login-security'], queryFn: async () => (await api.get<MfaSettings>('/auth/mfa')).data });
  const devices = useQuery({ queryKey: ['trusted-login-devices'], queryFn: async () => (await api.get('/auth/mfa/devices')).data });
  const [mode, setMode] = useState<MfaSettings['mode']>('none');
  const [frequency, setFrequency] = useState<MfaSettings['frequency']>('every_login');
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (query.data) {
      setMode(query.data.mode);
      setFrequency(query.data.frequency);
    }
  }, [query.data]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      await api.put('/auth/mfa', { mode, frequency });
      await qc.invalidateQueries({ queryKey: ['login-security'] });
      await qc.invalidateQueries({ queryKey: ['trusted-login-devices'] });
      setNotice('Preferencias de inicio de sesión guardadas.');
    } catch (e: any) {
      const code = e?.response?.data?.error;
      setError(code === 'MFA_TOTP_NOT_CONFIGURED'
        ? 'Configura primero tu autenticador TOTP.'
        : code === 'EMAIL_DELIVERY_NOT_CONFIGURED'
          ? 'El administrador aún no configuró el envío seguro de correo.'
          : 'No se pudieron guardar las preferencias.');
    } finally { setBusy(false); }
  };

  const startTotp = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await api.post('/auth/mfa/totp/start', { password });
      setSecret(data.secret); setOtpauthUrl(data.otpauthUrl); setPassword('');
      setNotice('Escanea el enlace con tu aplicación autenticadora y confirma el código actual.');
    } catch (e: any) {
      setError(e?.response?.data?.error === 'INVALID_CREDENTIALS' ? 'La contraseña no coincide.' : 'No se pudo iniciar la configuración 2FA.');
    } finally { setBusy(false); }
  };

  const confirmTotp = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await api.post('/auth/mfa/totp/confirm', { code: totpCode });
      setSecret(''); setOtpauthUrl(''); setTotpCode('');
      await qc.invalidateQueries({ queryKey: ['login-security'] });
      setNotice('Autenticador configurado correctamente.');
    } catch (e: any) {
      setError(e?.response?.data?.error === 'TOTP_SETUP_EXPIRED' ? 'La configuración venció. Vuelve a iniciarla.' : 'El código no coincide.');
    } finally { setBusy(false); }
  };

  const forgetDevices = async () => {
    if (!confirm('¿Quitar la confianza de todos los dispositivos guardados?')) return;
    setBusy(true); setError('');
    try {
      await api.delete('/auth/mfa/devices');
      await qc.invalidateQueries({ queryKey: ['trusted-login-devices'] });
      setNotice('Se cerró la confianza de los dispositivos guardados. Se solicitará MFA en el próximo inicio.');
    } catch { setError('No se pudieron quitar los dispositivos guardados.'); }
    finally { setBusy(false); }
  };

  const data = query.data;
  return <section className="glass mb-5 rounded-2xl p-5">
    <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-vault-primary"><ShieldCheck size={19}/>Seguridad al iniciar sesión</h2>
    <p className="mb-4 text-xs text-vault-muted">Elige cómo y cuándo verificar los inicios de sesión. La opción «Solo contraseña» no solicita 2FA. Para habilitarlo, configura primero el autenticador TOTP y guarda la preferencia. El PIN de Hypercloud no se usa para iniciar sesión.</p>
    {query.isLoading && <p className="text-sm text-vault-muted">Cargando preferencias…</p>}
    {data && <div className="space-y-4">
      <label className="block text-sm">Verificación
        <select value={mode} onChange={e => setMode(e.target.value as MfaSettings['mode'])} className="focus-neon mt-1 w-full rounded-xl border border-white/10 bg-black p-3">
          <option value="none">Solo contraseña</option><option value="email">Código al correo ({data.emailHint})</option><option value="totp">App autenticadora (TOTP)</option><option value="both">Correo + app autenticadora</option>
        </select>
      </label>
      <label className="block text-sm">Frecuencia
        <select value={frequency} onChange={e => setFrequency(e.target.value as MfaSettings['frequency'])} className="focus-neon mt-1 w-full rounded-xl border border-white/10 bg-black p-3">
          <option value="every_login">Cada inicio de sesión</option><option value="new_device">Una vez por dispositivo nuevo</option><option value="remember_30_days">Volver a pedir después de 30 días</option>
        </select>
      </label>
      <p className="text-xs text-vault-muted">
        {frequency === 'every_login'
          ? 'Se solicitará MFA cada vez que se inicie sesión después de cerrar la sesión actual.'
          : frequency === 'new_device'
            ? 'Tras verificar por primera vez, este dispositivo quedará confiable durante 365 días. Otros dispositivos deberán verificar una vez.'
            : 'Tras verificar, este dispositivo quedará confiable durante 30 días; luego se volverá a solicitar MFA.'}
      </p>
      {(mode === 'email' || mode === 'both') && <div className={`flex items-start gap-2 rounded-xl p-3 text-xs ${data.emailDeliveryConfigured ? 'bg-white/5 text-vault-muted' : 'border border-amber-300/20 bg-amber-300/5 text-amber-100'}`}><MailCheck size={16} className="mt-0.5 shrink-0"/>{data.emailDeliveryConfigured ? `El código llegará a ${data.emailHint}.` : 'El correo de verificación está deshabilitado hasta que el administrador configure el proveedor de envío.'}</div>}
      {(mode === 'totp' || mode === 'both') && <div className="rounded-xl border border-white/10 p-3">
        <div className="flex items-start gap-2 text-sm"><KeyRound className="mt-0.5 text-vault-primary" size={17}/><div><b>Autenticador TOTP</b><p className="text-xs text-vault-muted">{data.totpConfigured ? 'Configurado y listo para verificar.' : 'Configura una app autenticadora antes de activarlo.'}</p></div></div>
        {!data.totpConfigured && !secret && <form onSubmit={startTotp} className="mt-3 flex flex-wrap gap-2">
          <input required type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Confirma tu contraseña" className="focus-neon min-w-0 flex-1 rounded-xl bg-black/50 p-2 text-sm"/>
          <button disabled={busy} className="rounded-xl border border-vault-primary/30 px-3 py-2 text-xs text-vault-primary">Configurar 2FA</button>
        </form>}
        {secret && <div className="mt-3 space-y-3">
          <p className="text-xs text-vault-muted">Escanea el enlace o introduce este secreto manualmente. Solo se muestra durante esta configuración.</p>
          <a href={otpauthUrl} className="text-xs text-vault-primary underline">Abrir en aplicación autenticadora</a>
          <code className="block break-all rounded-lg bg-black p-2 font-mono text-xs">{secret}</code>
          <form onSubmit={confirmTotp} className="flex gap-2">
            <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={totpCode} onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))} placeholder="Código de 6 dígitos" className="focus-neon min-w-0 flex-1 rounded-xl bg-black/50 p-2 text-sm"/>
            <button disabled={busy} className="rounded-xl bg-vault-primary px-3 py-2 text-xs font-bold text-black">Confirmar</button>
          </form>
        </div>}
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={busy || query.isLoading} onClick={() => void save()} className="rounded-xl bg-vault-primary px-4 py-2 text-sm font-bold text-black disabled:opacity-50">Guardar seguridad</button>
        <button disabled={busy || !devices.data?.length} onClick={() => void forgetDevices()} className="flex items-center gap-1 rounded-xl border border-white/10 px-3 py-2 text-xs disabled:opacity-50"><Trash2 size={14}/>Olvidar dispositivos confiables</button>
        <span className="flex items-center gap-1 text-xs text-vault-muted"><Smartphone size={14}/>{devices.data?.length || 0} dispositivos guardados</span>
      </div>
      {error && <p role="alert" className="text-sm text-vault-error">{error}</p>}
      {notice && <p role="status" className="text-sm text-vault-primary">{notice}</p>}
    </div>}
  </section>;
}