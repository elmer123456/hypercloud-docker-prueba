import axios from 'axios';
import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle, Check, Clipboard, Copy, KeyRound, LoaderCircle, LogOut, MailCheck, RefreshCw, Shield, ShieldAlert, UserCog, Users, XCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { BrandMark } from '../components/BrandMark';

const adminApi = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://localhost:4000/api' });
const field = 'focus-neon w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm';
const toMessage = (error: any) => {
  const code = error?.response?.data?.error;
  const map: Record<string, string> = {
    ADMIN_SETUP_DISABLED: 'El administrador debe configurar ADMIN_SETUP_TOKEN en el entorno privado de la API.',
    EMAIL_DELIVERY_UNAVAILABLE: 'No se pudo enviar el correo. Configura RESEND_API_KEY y MAIL_FROM en el entorno de la API.',
    INVALID_ADMIN_CREDENTIALS: 'Usuario o contraseña incorrectos.',
    INVALID_TOTP_CODE: 'El código 2FA no es válido o ya fue usado.',
    INVALID_EMAIL_CODE: 'El código enviado al correo no coincide.',
    ADMIN_ALREADY_EXISTS: 'La configuración inicial ya se completó.',
    INVALID_INPUT: 'Revisa los datos ingresados.',
  };
  return map[code] || error?.response?.data?.message || 'No se pudo completar la solicitud.';
};

type AdminOverview = { users: number; activeUsers: number; suspendedUsers: number; pendingUsers: number; codes: number; usableCodes: number; accounts: number };
type AdminUser = { id: string; email: string; createdAt: string; activatedAt: string | null; isSuspended: boolean; accountLimit: number | null; _count: { accounts: number } };
type ActivationCode = { id: string; codeLabel: string; maxUses: number; useCount: number; expiresAt: string | null; revokedAt: string | null; note: string | null; createdAt: string };

export function AdminPanelPage() {
  const [setupState, setSetupState] = useState<{ needsSetup: boolean; setupEnabled: boolean } | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [setupChallenge, setSetupChallenge] = useState('');
  const [loginUser, setLoginUser] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [loginChallenge, setLoginChallenge] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const [loginEmailCode, setLoginEmailCode] = useState('');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [codes, setCodes] = useState<ActivationCode[]>([]);
  const [query, setQuery] = useState('');
  const [userPage, setUserPage] = useState(0);
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(() => new Set());
   const [quantity, setQuantity] = useState(100);
const [note, setNote] = useState('');
  const [newCodes, setNewCodes] = useState<string[]>([]);

  const authorized = Boolean(token);
  const setupAuth = useMemo(() => ({ headers: { 'x-admin-setup-token': setupToken } }), [setupToken]);
  async function loadSetupState() {
    try {
      const { data } = await adminApi.get('/admin/setup/status');
      setSetupState(data);
    } catch {
      setSetupState({ needsSetup: false, setupEnabled: false });
      setError('No se pudo consultar el panel administrador.');
    }
  }
  async function loadPanel(currentToken = token, page = userPage, search = query) {
    const config = { headers: { Authorization: `Bearer ${currentToken}` } };
    const [o, u, c] = await Promise.all([
      adminApi.get('/admin/overview', config),
      adminApi.get('/admin/users', { ...config, params: { q: search, page } }),
      adminApi.get('/admin/codes', config),
    ]);
    setOverview(o.data); setUsers(u.data.items); setCodes(c.data.items);
  }

  useEffect(() => { void loadSetupState(); }, []);
  useEffect(() => {
    if (!token) return;
    void loadPanel(token).catch(() => { setToken(''); setError('La sesión del panel venció. Inicia sesión de nuevo.'); });
  }, [token]);

  async function getTotpSecret(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await adminApi.post('/admin/setup/secret', { email }, setupAuth);
      setTotpSecret(data.secret); setTotpUri(data.otpauthUrl);
      setNotice('Agrega este secreto a una app autenticadora antes de continuar.');
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function sendSetupEmail() {
    setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await adminApi.post('/admin/setup/email', { email }, setupAuth);
      setSetupChallenge(data.challengeId); setNotice('Código enviado al correo del administrador.');
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function finishSetup(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await adminApi.post('/admin/setup', { username, email, password, totpSecret, totpCode, emailCode, challengeId: setupChallenge }, setupAuth);
      setSetupState({ needsSetup: false, setupEnabled: false });
      setNotice('Administrador creado. Ya puedes iniciar sesión.');
      setSetupToken(''); setPassword(''); setTotpSecret(''); setTotpUri('');
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function startLogin(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await adminApi.post('/admin/login', { username: loginUser, password: loginPassword, totpCode: loginTotp });
      setLoginChallenge(data.challengeId); setEmailHint(data.emailHint); setNotice('Se envió un código de un solo uso al correo administrador.');
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function finishLogin(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const { data } = await adminApi.post('/admin/login/verify-email', { challengeId: loginChallenge, emailCode: loginEmailCode });
      setToken(data.token); setLoginPassword(''); setLoginTotp(''); setLoginEmailCode('');
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function generateCodes(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice(''); setNewCodes([]);
    try {
       const { data } = await adminApi.post('/admin/codes/generate', {
quantity, note: note || undefined,
}, { headers: { Authorization: `Bearer ${token}` } });
      setNewCodes(data.codes); setNotice(`Se generaron ${data.count.toLocaleString('es')} códigos. Cópialos o descárgalos ahora: luego solo se conserva su huella.`);
      await loadPanel();
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function moderate(user: AdminUser) {
    setBusy(true); setError('');
    try {
      await adminApi.patch(`/admin/users/${user.id}`, { isSuspended: !user.isSuspended, revokeSessions: true }, { headers: { Authorization: `Bearer ${token}` } });
      await loadPanel();
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function setAccountLimit(user: AdminUser, value: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await adminApi.patch(`/admin/users/${user.id}`, { accountLimit: value === 'legacy' ? null : Number(value) }, { headers: { Authorization: `Bearer ${token}` } });
      setNotice(`Límite actualizado para ${user.email}.`);
      await loadPanel();
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function bulkModerate(isSuspended: boolean) {
    const ids = Array.from(selectedUsers);
    if (!ids.length) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await adminApi.patch('/admin/users/bulk', { ids, isSuspended, revokeSessions: true }, { headers: { Authorization: `Bearer ${token}` } });
      setSelectedUsers(new Set());
      setNotice(`${data.updated} cuentas ${isSuspended ? 'suspendidas' : 'reactivadas'}; las sesiones anteriores se invalidaron.`);
      await loadPanel();
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function revokeCode(code: ActivationCode) {
    setBusy(true); setError('');
    try {
      await adminApi.post(`/admin/codes/${code.id}/revoke`, {}, { headers: { Authorization: `Bearer ${token}` } });
      await loadPanel();
    } catch (e) { setError(toMessage(e)); }
    finally { setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice('Copiado al portapapeles.'); }
    catch { setError('No se pudo acceder al portapapeles de este navegador.'); }
  }
  function downloadCodes() {
    const blob = new Blob([newCodes.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'hypercloud-codigos-activacion.txt'; a.click();
    URL.revokeObjectURL(url);
  }

  const visibleUsers = users;
  const exit = () => { setToken(''); setOverview(null); setUsers([]); setCodes([]); };
  const message = error || notice;

  return (
    <main className="min-h-screen bg-black px-4 py-6 text-white sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark className="h-11 w-11 rounded-xl"/>
            <div><h1 className="text-2xl font-black">Hypercloud <span className="text-vault-primary">Admin</span></h1><p className="text-xs text-vault-muted">Consola separada de administración y moderación</p></div>
          </div>
          {authorized && <button onClick={exit} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm"><LogOut size={15}/>Cerrar sesión</button>}
        </header>

        {message && <div role={error ? 'alert' : 'status'} className={`mb-4 flex items-start gap-2 rounded-xl border p-3 text-sm ${error ? 'border-red-300/20 bg-red-300/5 text-red-100' : 'border-vault-primary/20 bg-vault-primary/5 text-vault-primary'}`}>{error ? <AlertCircle size={16}/> : <Check size={16}/>}<span>{message}</span><button onClick={() => { setError(''); setNotice(''); }} className="ml-auto"><XCircle size={16}/></button></div>}

        {setupState?.needsSetup && (
          <section className="glass mx-auto max-w-xl rounded-3xl p-5 sm:p-7">
            <h2 className="flex items-center gap-2 text-xl font-bold"><Shield className="text-vault-primary"/>Crear administrador inicial</h2>
            <p className="my-3 text-sm text-vault-muted">El primer administrador se configura una sola vez. Requiere el token de bootstrap del entorno, TOTP y verificación por correo.</p>
            {!setupState.setupEnabled && <p className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-100">El bootstrap está deshabilitado. Define <code>ADMIN_SETUP_TOKEN</code> en el entorno privado del servicio API y configura envío de correo antes de empezar.</p>}
            <form onSubmit={getTotpSecret} className="mt-4 space-y-3">
              <input required value={setupToken} onChange={e => setSetupToken(e.target.value)} type="password" placeholder="Token de configuración inicial" className={field}/>
              <input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Correo del administrador" className={field}/>
              <button disabled={busy || !setupState.setupEnabled} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">{busy ? <LoaderCircle className="animate-spin"/> : <KeyRound/>}Generar configuración 2FA</button>
            </form>
            {totpSecret && <div className="mt-4 space-y-3 rounded-2xl border border-white/10 p-4">
              <p className="text-sm">Añade este secreto a tu autenticador. Es visible solo durante esta configuración:</p>
              <code className="block break-all rounded-lg bg-black p-3 text-sm text-vault-primary">{totpSecret}</code>
              <a href={totpUri} className="inline-flex items-center gap-2 text-xs text-vault-primary underline">Abrir enlace otpauth</a>
              <button onClick={sendSetupEmail} disabled={busy} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/10 text-sm"><MailCheck size={16}/>Enviar código al correo</button>
              {setupChallenge && <form onSubmit={finishSetup} className="space-y-3">
                <input required minLength={3} maxLength={80} value={username} onChange={e => setUsername(e.target.value)} placeholder="Usuario administrador" className={field}/>
                <input required minLength={12} type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Contraseña (mín. 12)" className={field}/>
                <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={totpCode} onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))} placeholder="Código actual de tu app 2FA" className={field}/>
                <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={emailCode} onChange={e => setEmailCode(e.target.value.replace(/\D/g, ''))} placeholder="Código enviado al correo" className={field}/>
                <button disabled={busy} className="min-h-11 w-full rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">Confirmar y crear administrador</button>
              </form>}
            </div>}
          </section>
        )}

        {!authorized && setupState && !setupState.needsSetup && (
          <section className="glass mx-auto max-w-md rounded-3xl p-5 sm:p-7">
            <h2 className="mb-4 flex items-center gap-2 text-xl font-bold"><ShieldAlert className="text-vault-primary"/>Acceso administrador</h2>
            {!loginChallenge ? <form onSubmit={startLogin} className="space-y-3">
              <input required autoComplete="username" value={loginUser} onChange={e => setLoginUser(e.target.value)} placeholder="Usuario administrador" className={field}/>
              <input required autoComplete="current-password" type="password" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} placeholder="Contraseña" className={field}/>
              <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={loginTotp} onChange={e => setLoginTotp(e.target.value.replace(/\D/g, ''))} placeholder="Código de autenticador 2FA" className={field}/>
              <button disabled={busy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black">{busy ? <LoaderCircle className="animate-spin"/> : <Shield/>}Verificar e iniciar sesión</button>
            </form> : <form onSubmit={finishLogin} className="space-y-3">
              <p className="text-sm text-vault-muted">Introduce el código enviado a {emailHint}.</p>
              <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={loginEmailCode} onChange={e => setLoginEmailCode(e.target.value.replace(/\D/g, ''))} placeholder="Código de correo" className={field}/>
              <button disabled={busy} className="min-h-11 w-full rounded-xl bg-vault-primary font-bold text-black">Confirmar correo</button>
              <button type="button" onClick={() => { setLoginChallenge(''); setLoginEmailCode(''); }} className="w-full text-xs text-vault-muted underline">Volver a iniciar sesión</button>
            </form>}
          </section>
        )}

        {authorized && overview && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-vault-muted">Herramientas privadas: moderación, códigos y métricas agregadas.</p>
              <button onClick={() => void loadPanel()} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm"><RefreshCw size={15}/>Actualizar</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Usuarios', overview.users, Users], ['Activos', overview.activeUsers, Check], ['Pendientes', overview.pendingUsers, KeyRound], ['Suspendidos', overview.suspendedUsers, ShieldAlert],
                ['Códigos creados', overview.codes, Clipboard], ['Usables', overview.usableCodes, Check], ['Cuentas vinculadas', overview.accounts, Activity],
              ].map(([label, value, Icon]: any) => <div key={label} className="glass rounded-2xl p-4"><Icon size={17} className="mb-2 text-vault-primary"/><div className="text-2xl font-black">{Number(value).toLocaleString('es')}</div><div className="text-xs text-vault-muted">{label}</div></div>)}
            </div>

            <section className="glass rounded-2xl p-4 sm:p-5">
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><KeyRound className="text-vault-primary"/>Generador de códigos de activación</h2>
               <p className="mb-3 text-xs text-vault-muted">Cada código contiene 12 caracteres aleatorios, se usa una sola vez y vence a los 5 minutos.</p>
<form onSubmit={generateCodes} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[.7fr_1.2fr_auto]">
<label className="text-xs text-vault-muted">Cantidad<input type="number" min={1} max={5000} value={quantity} onChange={e => setQuantity(Math.max(1, Math.min(5000, Number(e.target.value))))} className={`${field} mt-1`}/></label>
<label className="text-xs text-vault-muted">Nota / lote<input maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="Ej. Lote noviembre" className={`${field} mt-1`}/></label>
<button disabled={busy} className="flex min-h-10 items-center justify-center gap-2 self-end rounded-xl bg-vault-primary px-4 font-bold text-black disabled:opacity-50">{busy ? <LoaderCircle className="animate-spin"/> : <KeyRound size={16}/>}Generar</button>
</form>
              {newCodes.length > 0 && <div className="mt-4 rounded-xl border border-vault-primary/20 bg-vault-primary/[.04] p-3">
                <div className="mb-2 flex flex-wrap gap-2"><button onClick={() => void copy(newCodes.join('\n'))} className="flex items-center gap-2 rounded-lg bg-vault-primary px-3 py-2 text-xs font-bold text-black"><Copy size={14}/>Copiar todos</button><button onClick={downloadCodes} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs"><Clipboard size={14}/>Descargar TXT</button></div>
                <textarea readOnly value={newCodes.join('\n')} rows={Math.min(8, newCodes.length)} className="w-full rounded-xl bg-black/70 p-3 font-mono text-xs text-vault-primary"/>
                <p className="mt-2 text-xs text-amber-100">Guarda este listado ahora. Por seguridad, los códigos completos no se pueden recuperar después.</p>
              </div>}
            </section>

            <section className="glass rounded-2xl p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-lg font-bold"><UserCog className="text-vault-primary"/>Usuarios</h2><div className="flex min-w-0 flex-1 gap-2 sm:max-w-lg"><input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setUserPage(0); void loadPanel(token, 0, query); } }} placeholder="Buscar por correo o ID" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm"/><button onClick={() => { setUserPage(0); void loadPanel(token, 0, query); }} className="rounded-xl border border-white/10 px-3 text-xs">Buscar</button></div></div>
              {selectedUsers.size > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-vault-primary/[.06] p-3 text-xs">
                <span className="mr-auto">{selectedUsers.size} seleccionados</span>
                <button disabled={busy} onClick={() => void bulkModerate(true)} className="rounded-lg border border-red-300/20 px-3 py-2 text-red-200">Suspender y cerrar sesiones</button>
                <button disabled={busy} onClick={() => void bulkModerate(false)} className="rounded-lg border border-vault-primary/30 px-3 py-2 text-vault-primary">Reactivar y cerrar sesiones</button>
                <button onClick={() => setSelectedUsers(new Set())} className="px-2 text-vault-muted">Limpiar</button>
              </div>}
              {visibleUsers.length > 0 && <label className="mb-2 flex items-center gap-2 px-2 text-xs text-vault-muted"><input type="checkbox" checked={visibleUsers.every(u => selectedUsers.has(u.id))} onChange={e => setSelectedUsers(previous => { const next = new Set(previous); for (const u of visibleUsers) e.target.checked ? next.add(u.id) : next.delete(u.id); return next; })} className="accent-[#39ff14]"/>Seleccionar esta página (máximo 50)</label>}
              <div className="space-y-2">{visibleUsers.map(u => <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/[.035] p-3">
                <input type="checkbox" checked={selectedUsers.has(u.id)} onChange={e => setSelectedUsers(previous => { const next = new Set(previous); e.target.checked ? next.add(u.id) : next.delete(u.id); return next; })} className="accent-[#39ff14]"/>
                <div className="min-w-0 flex-1"><b className="block truncate text-sm">{u.email}</b><small className="text-vault-muted">{u.activatedAt ? 'Activada' : 'Pendiente de activación'} · {u._count.accounts} cuentas · Límite {u.accountLimit ?? 'sin límite (legado)'} · Alta {new Date(u.createdAt).toLocaleDateString('es')}</small></div>
                <span className={`text-xs ${u.isSuspended ? 'text-red-300' : u.activatedAt ? 'text-vault-primary' : 'text-amber-200'}`}>{u.isSuspended ? 'Suspendida' : u.activatedAt ? 'Activa' : 'Pendiente'}</span>
                <select aria-label={`Límite de cuentas para ${u.email}`} disabled={busy} value={u.accountLimit == null ? 'legacy' : String(u.accountLimit)} onChange={e => void setAccountLimit(u, e.target.value)} className="rounded-lg border border-white/10 bg-black/40 px-2 py-2 text-xs">
                  <option value="legacy">Sin límite (legado)</option><option value="5">Trial · 5</option><option value="25">Premium · 25</option><option value="100">Enterprise · 100</option>
                </select>
                <button disabled={busy} onClick={() => void moderate(u)} className={`rounded-lg border px-3 py-2 text-xs ${u.isSuspended ? 'border-vault-primary/30 text-vault-primary' : 'border-red-300/20 text-red-200'}`}>{u.isSuspended ? 'Reactivar' : 'Suspender y cerrar sesiones'}</button>
              </div>)}</div>
              <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3 text-xs text-vault-muted"><span>Página {userPage + 1} · 50 usuarios por página</span><div className="flex gap-2"><button disabled={userPage === 0 || busy} onClick={() => { const p = Math.max(0, userPage - 1); setUserPage(p); void loadPanel(token, p); }} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-40">Anterior</button><button disabled={users.length < 50 || busy} onClick={() => { const p = userPage + 1; setUserPage(p); void loadPanel(token, p); }} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-40">Siguiente</button></div></div>
            </section>

            <section className="glass rounded-2xl p-4 sm:p-5">
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Clipboard className="text-vault-primary"/>Códigos emitidos</h2>
              <div className="space-y-2">{codes.map(c => <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/[.035] p-3">
                <code className="text-sm font-bold text-vault-primary">{c.codeLabel}••••</code><span className="text-xs text-vault-muted">{c.useCount}/{c.maxUses} usos · {c.note || 'Sin nota'} · vence {c.expiresAt ? new Date(c.expiresAt).toLocaleString('es') : 'nunca'}</span>
                <span className={`ml-auto text-xs ${c.revokedAt ? 'text-red-300' : c.useCount >= c.maxUses ? 'text-amber-200' : 'text-vault-primary'}`}>{c.revokedAt ? 'Revocado' : c.useCount >= c.maxUses ? 'Agotado' : 'Disponible'}</span>
                {!c.revokedAt && <button disabled={busy} onClick={() => void revokeCode(c)} className="rounded-lg border border-red-300/20 px-3 py-2 text-xs text-red-200">Revocar</button>}
              </div>)}</div>
            </section>
          </motion.div>
        )}
      </div>
    </main>
  );
}