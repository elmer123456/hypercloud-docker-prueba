import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { api } from '../services/api';
import { importManagedVaultKey } from '../lib/vaultCrypto';
import {
  hasOfflineProjectAccess,
  ensureOfflineProjectKey,
  readOfflineProjectKey,
  saveOfflineProjectPin,
  verifyOfflineProjectPin,
} from '../lib/offlineProjects';

type PinStatus = { configured: boolean; migrationRequired: boolean; recoveryEnabled?: boolean };
type PinAccessValue = {
  vaultKey: CryptoKey | null;
  setVaultKey: (key: CryptoKey | null) => void;
  offlineProjectKey: CryptoKey | null;
  migrationRequired: boolean;
  setMigrationRequired: (required: boolean) => void;
  offlineMode: boolean;
  relock: () => void;
};

const PinAccessContext = createContext<PinAccessValue | null>(null);
const PIN_TOKEN_KEY = 'hypercloud-pin-token';
const PIN_LAST_ACTIVE_KEY = 'hypercloud-pin-last-active';
const input = 'focus-neon w-full rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-sm text-white';

export function notePinActivity(): void {
  try {
    sessionStorage.setItem(PIN_LAST_ACTIVE_KEY, String(Date.now()));
  } catch {
    // Security timers still fall back to the in-memory timer when storage is unavailable.
  }
}

export async function revokePinSession(): Promise<void> {
  let token: string | null = null;
  try {
    token = sessionStorage.getItem(PIN_TOKEN_KEY);
    sessionStorage.removeItem(PIN_TOKEN_KEY);
    sessionStorage.removeItem(PIN_LAST_ACTIVE_KEY);
  } catch {
    return;
  }
  if (token) {
    await api.post('/security/pin/lock', { pinToken: token }).catch(() => {});
  }
}

function pinError(error: any) {
  const code = error?.response?.data?.error;
  if (code === 'INVALID_PIN') return 'Ese PIN no coincide. Inténtalo de nuevo.';
  if (code === 'PIN_TEMPORARILY_LOCKED') return 'Se alcanzó el límite de intentos. Espera 15 minutos y vuelve a intentarlo.';
  if (code === 'PIN_ALREADY_CONFIGURED') return 'El PIN ya se configuró. Actualiza la pantalla e introdúcelo.';
  if (code === 'PIN_NOT_CONFIGURED') return 'Primero configura el PIN para esta cuenta.';
  return error?.response?.data?.message || 'No se pudo validar el PIN. Comprueba la conexión e inténtalo de nuevo.';
}

export function usePinAccess() {
  const value = useContext(PinAccessContext);
  if (!value) throw new Error('usePinAccess debe usarse dentro de PinProtected.');
  return value;
}

export function PinProtected({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<PinStatus | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [offlineProjectKey, setOfflineProjectKey] = useState<CryptoKey | null>(null);
  const [offlineAvailable, setOfflineAvailable] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<'setup' | 'activate' | 'reset'>('setup');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoverySecret, setRecoverySecret] = useState('');
  const [recoveryUri, setRecoveryUri] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');

  const loadVaultKey = useCallback(async () => {
    try {
      const { data } = await api.get('/security/pin/key');
      const key = await importManagedVaultKey(data.key);
      await ensureOfflineProjectKey(key);
      setVaultKey(key);
      setOfflineProjectKey(key);
      setMigrationRequired(false);
    } catch (e: any) {
      const code = e?.response?.data?.error;
      if (code === 'PIN_MIGRATION_REQUIRED') {
        setVaultKey(null);
        setOfflineProjectKey(await ensureOfflineProjectKey());
        setMigrationRequired(true);
        return;
      }
      if (code === 'VAULT_NOT_CONFIGURED') {
        setVaultKey(null);
        setOfflineProjectKey(await ensureOfflineProjectKey());
        setMigrationRequired(false);
        return;
      }
      throw e;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      setChecking(true);
      const cachedAccess = await hasOfflineProjectAccess();
      const cachedKey = cachedAccess ? await readOfflineProjectKey() : null;
      if (!active) return;
      if (cachedAccess && cachedKey) {
        setOfflineAvailable(true);
        setOfflineProjectKey(cachedKey);
        setStatus({ configured: true, migrationRequired: false });
        setOfflineMode(true);
        setChecking(false);
        if (sessionStorage.getItem(PIN_TOKEN_KEY)) setAuthorized(true);
      }
      try {
        const { data } = await api.get<PinStatus>('/security/pin/status');
        if (!active) return;
        setStatus(data);
        const existingToken = sessionStorage.getItem(PIN_TOKEN_KEY);
        if (data.configured && existingToken) {
          try {
            await loadVaultKey();
            if (!active) return;
            setAuthorized(true);
            setOfflineMode(false);
          } catch {
            if (!cachedKey) throw new Error('No se pudo abrir la clave de la bóveda.');
            setOfflineProjectKey(cachedKey);
            setAuthorized(true);
            setOfflineMode(true);
          }
        } else {
          sessionStorage.removeItem(PIN_TOKEN_KEY);
          if (!cachedAccess) setAuthorized(false);
          setMigrationRequired(data.migrationRequired);
          setOfflineMode(false);
        }
      } catch {
        if (active && !cachedAccess) setError('No se pudo comprobar el estado del PIN. Vuelve a intentarlo.');
      } finally {
        if (active) setChecking(false);
      }
    };
    void initialize();
    return () => { active = false; };
  }, [loadVaultKey]);

  const relock = useCallback(() => {
    revokePinSession();
    setAuthorized(false);
    setVaultKey(null);
    setOfflineProjectKey(null);
    setOfflineMode(false);
    setMigrationRequired(false);
    setPin('');
    setConfirmPin('');
  }, []);

  useEffect(() => {
    const onLock = () => {
      setError('');
      relock();
    };
    window.addEventListener('hypercloud-pin-required', onLock);
    window.addEventListener('hypercloud-pin-lock', onLock);
    return () => {
      window.removeEventListener('hypercloud-pin-required', onLock);
      window.removeEventListener('hypercloud-pin-lock', onLock);
    };
  }, [relock]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!status || pin.length < 4 || pin.length > 12 || /\s/u.test(pin)) {
      setError('El PIN debe tener entre 4 y 12 caracteres y no contener espacios.');
      return;
    }
    if (!status.configured && pin !== confirmPin) {
      setError('La confirmación del PIN no coincide.');
      return;
    }

    setBusy(true);
    setError('');

    if (offlineAvailable && status.configured) {
      try {
        const valid = await verifyOfflineProjectPin(pin);
        if (!valid) {
          setError('Ese PIN no coincide con el de la copia local.');
          setBusy(false);
          setPin('');
          return;
        }
        const localKey = await readOfflineProjectKey();
        if (!localKey) throw new Error('No se encontró la clave cifrada de esta copia local.');
        setOfflineProjectKey(localKey);
        setAuthorized(true);
        setOfflineMode(true);
        setBusy(false);
        setPin('');
        setConfirmPin('');

        if (navigator.onLine) {
          void api.post('/security/pin/verify', { pin }).then(async response => {
            sessionStorage.setItem(PIN_TOKEN_KEY, response.data.pinToken);
            notePinActivity();
            window.dispatchEvent(new Event('hypercloud-pin-unlocked'));
            await loadVaultKey();
            setOfflineMode(false);
          }).catch((remoteError: any) => {
            const code = remoteError?.response?.data?.error;
            if (code === 'INVALID_PIN' || code === 'PIN_TEMPORARILY_LOCKED' || code === 'PIN_NOT_CONFIGURED') {
              relock();
              setError(pinError(remoteError));
            }
          });
        }
        return;
      } catch (offlineError: any) {
        setError(offlineError?.message || 'No se pudo abrir la copia local.');
        setBusy(false);
        setPin('');
        return;
      }
    }

    setChecking(true);
    try {
      const response = status.configured
        ? await api.post('/security/pin/verify', { pin })
        : await api.post('/security/pin/setup', { pin });
      sessionStorage.setItem(PIN_TOKEN_KEY, response.data.pinToken);
      notePinActivity();
      window.dispatchEvent(new Event('hypercloud-pin-unlocked'));
      setStatus({ configured: true, migrationRequired: !!response.data.migrationRequired });
      setAuthorized(true);
      await saveOfflineProjectPin(pin);
      await loadVaultKey();
      setOfflineAvailable(true);
      setOfflineMode(false);
    } catch (e: any) {
      sessionStorage.removeItem(PIN_TOKEN_KEY);
      sessionStorage.removeItem(PIN_LAST_ACTIVE_KEY);
      setAuthorized(false);
      setError(pinError(e));
    } finally {
      setPin('');
      setConfirmPin('');
      setBusy(false);
      setChecking(false);
    }
  }

  function closeRecovery() {
    if (recoveryBusy) return;
    setRecoveryOpen(false);
    setRecoveryPassword('');
    setRecoverySecret('');
    setRecoveryUri('');
    setRecoveryCode('');
    setNewPin('');
    setConfirmNewPin('');
    setRecoveryError('');
  }

  async function openRecovery() {
    setRecoveryError('');
    setRecoveryBusy(true);
    try {
      const { data } = await api.get<PinStatus>('/security/pin/status');
      setStatus(data);
      setRecoveryMode(data.recoveryEnabled ? 'reset' : 'setup');
      setRecoveryOpen(true);
    } catch (e: any) {
      setRecoveryError(e?.response?.data?.message || 'No se pudo comprobar el estado de recuperación.');
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function startRecovery(e: React.FormEvent) {
    e.preventDefault();
    setRecoveryBusy(true);
    setRecoveryError('');
    try {
      const { data } = await api.post('/security/pin/recovery/start', { password: recoveryPassword });
      setRecoverySecret(data.secret);
      setRecoveryUri(data.otpauthUrl);
      setRecoveryMode('activate');
    } catch (e: any) {
      const code = e?.response?.data?.error;
      setRecoveryError(code === 'INVALID_CREDENTIALS'
        ? 'La contraseña de Hypercloud no coincide.'
        : code === 'PIN_RECOVERY_ALREADY_CONFIGURED'
          ? 'Ya existe un autenticador de recuperación. Cierra y vuelve a abrir para restablecer el PIN.'
          : e?.response?.data?.message || 'No se pudo iniciar la recuperación.');
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function finishRecovery(e: React.FormEvent) {
    e.preventDefault();
    setRecoveryError('');
    if (newPin.length < 4 || newPin.length > 12 || /\s/u.test(newPin)) {
      setRecoveryError('El nuevo PIN debe tener entre 4 y 12 caracteres y no contener espacios.');
      return;
    }
    if (newPin !== confirmNewPin) {
      setRecoveryError('La confirmación del PIN no coincide.');
      return;
    }

    setRecoveryBusy(true);
    try {
      const endpoint = recoveryMode === 'activate'
        ? '/security/pin/recovery/activate'
        : '/security/pin/recovery/reset';
      const { data } = await api.post(endpoint, {
        password: recoveryPassword,
        code: recoveryCode,
        newPin,
      });
      sessionStorage.setItem(PIN_TOKEN_KEY, data.pinToken);
      notePinActivity();
      window.dispatchEvent(new Event('hypercloud-pin-unlocked'));
      setStatus({ configured: true, migrationRequired: !!data.migrationRequired, recoveryEnabled: true });
      setMigrationRequired(!!data.migrationRequired);
      await loadVaultKey();
      setRecoveryOpen(false);
      setRecoveryPassword('');
      setRecoverySecret('');
      setRecoveryUri('');
      setRecoveryCode('');
      setNewPin('');
      setConfirmNewPin('');
      setAuthorized(true);
      setPin('');
      setConfirmPin('');
    } catch (e: any) {
      const code = e?.response?.data?.error;
      setRecoveryError(code === 'INVALID_CREDENTIALS'
        ? 'La contraseña de Hypercloud no coincide.'
        : code === 'INVALID_RECOVERY_CODE'
          ? 'El código no coincide o ya venció. Espera al siguiente y vuelve a intentarlo.'
          : code === 'PIN_RECOVERY_SETUP_EXPIRED'
            ? 'La configuración venció. Empieza otra vez para generar una clave nueva.'
            : e?.response?.data?.message || 'No se pudo restablecer el PIN.');
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function copyRecoveryUri() {
    try {
      await navigator.clipboard.writeText(recoveryUri);
    } catch {
      setRecoveryError('No se pudo copiar. Selecciona y copia el enlace de configuración.');
    }
  }

  const value = useMemo<PinAccessValue>(() => ({
    vaultKey,
    setVaultKey,
    offlineProjectKey,
    migrationRequired,
    setMigrationRequired,
    offlineMode,
    relock,
  }), [vaultKey, offlineProjectKey, migrationRequired, offlineMode, relock]);

  return (
    <PinAccessContext.Provider value={value}>
      {authorized ? children : (
        <div className="grid min-h-[52vh] place-items-center py-8">
          <section className="glass w-full max-w-md rounded-2xl p-5 sm:p-7">
            <div className="flex items-start gap-3">
              <span className="rounded-xl bg-vault-primary/10 p-3 text-vault-primary"><ShieldCheck size={22}/></span>
              <div>
                <h1 className="text-xl font-black">{status?.configured ? 'Introduce tu PIN' : 'Crea tu PIN'}</h1>
                <p className="mt-1 text-sm text-vault-muted">
                  Un solo PIN de 4–12 caracteres protege Proyectos, VibeX y Accesos + 2FA.
                </p>
              </div>
            </div>
            {checking ? (
              <p className="mt-5 text-sm text-vault-muted">Comprobando el acceso…</p>
            ) : !status ? (
              <div className="mt-4 space-y-3">
                {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
                <button type="button" onClick={() => window.location.reload()} className="min-h-10 rounded-xl border border-white/10 px-4 text-sm hover:border-vault-primary">Reintentar</button>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-5 space-y-3">
                <label className="block text-xs text-vault-muted">
                  PIN (4–12 caracteres)
                  <input
                    required
                    autoFocus
                    type="password"
                    autoComplete="off"
                    minLength={4}
                    maxLength={12}
                    value={pin}
                    onChange={e => setPin(e.target.value)}
                    className={`${input} mt-1`}
                    aria-label="PIN"
                  />
                </label>
                {!status.configured && (
                  <label className="block text-xs text-vault-muted">
                    Confirmar PIN
                    <input
                      required
                      type="password"
                      autoComplete="off"
                      minLength={4}
                      maxLength={12}
                      value={confirmPin}
                      onChange={e => setConfirmPin(e.target.value)}
                      className={`${input} mt-1`}
                      aria-label="Confirmar PIN"
                    />
                  </label>
                )}
                <p className="text-[11px] leading-relaxed text-vault-muted">
                  No uses espacios. Después de cinco intentos fallidos, el acceso se pausa temporalmente.
                </p>
                {offlineAvailable && (
                  <p className="rounded-lg border border-vault-primary/20 bg-vault-primary/5 p-2 text-[11px] text-vault-muted">
                    La copia de Proyectos está cifrada en este dispositivo y se puede abrir sin conexión con este PIN.
                  </p>
                )}
                {offlineMode && (
                  <p className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-2 text-[11px] text-amber-100">
                    Sin conexión con el servidor: se abrirá la copia local cifrada.
                  </p>
                )}
                {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
                <button
                  disabled={busy || pin.length < 4 || (!status.configured && pin !== confirmPin)}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50"
                >
                  <KeyRound size={16}/>
                  {busy ? 'Verificando…' : status.configured ? 'Desbloquear' : 'Guardar PIN'}
                </button>
              </form>
            )}
            {status?.configured && (
              <button
                type="button"
                onClick={() => void openRecovery()}
                disabled={recoveryBusy}
                className="mt-4 w-full text-center text-xs text-vault-primary underline underline-offset-4 disabled:opacity-50"
              >
                {recoveryBusy ? 'Comprobando recuperación…' : 'Olvidé mi PIN · Recuperar con 2FA'}
              </button>
            )}
          </section>

          <Dialog open={recoveryOpen} onClose={closeRecovery} className="relative z-50">
            <div className="fixed inset-0 bg-black/80"/>
            <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
              <DialogPanel className="glass my-4 max-h-[95vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <DialogTitle className="text-lg font-bold">
                    {recoveryMode === 'setup' ? 'Configurar recuperación 2FA' : 'Restablecer PIN con 2FA'}
                  </DialogTitle>
                  <button type="button" onClick={closeRecovery} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted">
                    <X size={18}/>
                  </button>
                </div>

                {recoveryMode === 'setup' ? (
                  <form onSubmit={startRecovery} className="mt-4 space-y-3">
                    <p className="text-sm leading-relaxed text-vault-muted">
                      Para recuperar el PIN, primero se verificará la contraseña de Hypercloud y se configurará un autenticador TOTP externo, como Google Authenticator, Microsoft Authenticator o Aegis. No se puede omitir esta verificación.
                    </p>
                    <label className="block text-xs text-vault-muted">
                      Contraseña de Hypercloud
                      <input
                        required
                        type="password"
                        autoComplete="current-password"
                        value={recoveryPassword}
                        onChange={e => setRecoveryPassword(e.target.value)}
                        className={`${input} mt-1`}
                      />
                    </label>
                    {recoveryError && <p role="alert" className="text-sm text-red-300">{recoveryError}</p>}
                    <button disabled={recoveryBusy || !recoveryPassword} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
                      <ShieldCheck size={16}/>{recoveryBusy ? 'Verificando…' : 'Generar clave 2FA'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={finishRecovery} className="mt-4 space-y-3">
                    <p className="text-sm leading-relaxed text-vault-muted">
                      {recoveryMode === 'activate'
                        ? 'Añade la clave a una app autenticadora externa. La clave temporal vence en 10 minutos; luego escribe el código actual y el nuevo PIN.'
                        : 'Escribe la contraseña de Hypercloud y el código actual de tu autenticador para elegir un PIN nuevo.'}
                    </p>
                    {recoveryMode === 'activate' && (
                      <div className="rounded-xl border border-vault-primary/20 bg-vault-primary/5 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-vault-primary">Clave secreta · no la compartas</p>
                        <code className="mt-1 block break-all text-sm tracking-wider text-white">{recoverySecret}</code>
                        <p className="mt-2 break-all text-[11px] text-vault-muted">{recoveryUri}</p>
                        <button type="button" onClick={() => void copyRecoveryUri()} className="mt-2 inline-flex items-center gap-1 text-xs text-vault-primary">
                          <Copy size={13}/>Copiar enlace de configuración
                        </button>
                      </div>
                    )}
                    <label className="block text-xs text-vault-muted">
                      Contraseña de Hypercloud
                      <input
                        required
                        type="password"
                        autoComplete="current-password"
                        value={recoveryPassword}
                        onChange={e => setRecoveryPassword(e.target.value)}
                        className={`${input} mt-1`}
                      />
                    </label>
                    <label className="block text-xs text-vault-muted">
                      Código actual del autenticador
                      <input
                        required
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        value={recoveryCode}
                        onChange={e => setRecoveryCode(e.target.value.replace(/\D/gu, '').slice(0, 6))}
                        className={`${input} mt-1`}
                      />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs text-vault-muted">
                        Nuevo PIN
                        <input
                          required
                          type="password"
                          autoComplete="new-password"
                          minLength={4}
                          maxLength={12}
                          value={newPin}
                          onChange={e => setNewPin(e.target.value)}
                          className={`${input} mt-1`}
                        />
                      </label>
                      <label className="block text-xs text-vault-muted">
                        Confirmar PIN
                        <input
                          required
                          type="password"
                          autoComplete="new-password"
                          minLength={4}
                          maxLength={12}
                          value={confirmNewPin}
                          onChange={e => setConfirmNewPin(e.target.value)}
                          className={`${input} mt-1`}
                        />
                      </label>
                    </div>
                    {recoveryError && <p role="alert" className="text-sm text-red-300">{recoveryError}</p>}
                    <button disabled={recoveryBusy || recoveryCode.length !== 6 || !newPin || newPin !== confirmNewPin || !recoveryPassword} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
                      <Check size={16}/>{recoveryBusy ? 'Validando y desbloqueando…' : 'Guardar PIN y desbloquear'}
                    </button>
                  </form>
                )}
              </DialogPanel>
            </div>
          </Dialog>
        </div>
      )}
    </PinAccessContext.Provider>
  );
}