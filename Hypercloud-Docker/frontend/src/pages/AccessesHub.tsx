import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { KeyRound, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { VaultPage } from './Vault';
import { AuthenticatorPage } from './Authenticator';
import { api, getWithStartupRetry } from '../services/api';
import { usePinAccess } from '../components/PinProtected';
import {
  createManagedVaultKeyMaterial, decryptVaultSecret, encryptVaultSecret,
  importManagedVaultKey, unlockVault,
} from '../lib/vaultCrypto';

type Tab = 'accesses' | '2fa';
type EncryptedRecord = { id: string; encryptedPayload: string };
type CipherRecord = { id: string; oldEncryptedPayload: string; encryptedPayload: string };
type VaultConfig = { configured: boolean; salt?: string | null; checkCiphertext?: string | null; wrappedKey?: boolean };
const pinInput = 'focus-neon w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white';

export function AccessesHubPage() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const pinAccess = usePinAccess();
  const configQ = useQuery({
    queryKey: ['vault-config'],
    queryFn: async ({ signal }) => (await getWithStartupRetry('/vault/config', signal)).data as VaultConfig,
    retry: false,
  });
  const tab: Tab = params.get('tab') === '2fa' ? '2fa' : 'accesses';
  const select = (value: Tab) => setParams(value === '2fa' ? { tab: '2fa' } : {}, { replace: true });

  const [masterKey, setMasterKey] = useState('');
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationError, setMigrationError] = useState('');
  const [changePinOpen, setChangePinOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [changePinError, setChangePinError] = useState('');
  const [changePinBusy, setChangePinBusy] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changePasswordError, setChangePasswordError] = useState('');
  const [changePasswordBusy, setChangePasswordBusy] = useState(false);

  const config = configQ.data;
  const migrationRequired = pinAccess.migrationRequired ||
    (!!config?.configured && !config.wrappedKey && !!config.salt && !!config.checkCiphertext);

  async function migrateLegacyVault(e: React.FormEvent) {
    e.preventDefault();
    if (!config?.salt || !config.checkCiphertext) {
      setMigrationError('No se encontró la configuración de la bóveda anterior.');
      return;
    }
    setMigrationBusy(true);
    setMigrationError('');
    try {
      const oldKey = await unlockVault(masterKey, { salt: config.salt, checkCiphertext: config.checkCiphertext });
      const [{ data: oldEntries }, { data: oldTokens }] = await Promise.all([
        api.get('/vault/items/secrets'),
        api.get('/authenticator/tokens/secrets'),
      ]) as [{ data: EncryptedRecord[] }, { data: EncryptedRecord[] }];

      const dataKey = createManagedVaultKeyMaterial();
      const newKey = await importManagedVaultKey(dataKey);
      const [entries, tokens] = await Promise.all([
        Promise.all(oldEntries.map(async item => {
          const secret = await decryptVaultSecret(oldKey, item.encryptedPayload);
          return {
            id: item.id,
            oldEncryptedPayload: item.encryptedPayload,
            encryptedPayload: await encryptVaultSecret(newKey, secret),
          } satisfies CipherRecord;
        })),
        Promise.all(oldTokens.map(async item => {
          const secret = await decryptVaultSecret(oldKey, item.encryptedPayload);
          return {
            id: item.id,
            oldEncryptedPayload: item.encryptedPayload,
            encryptedPayload: await encryptVaultSecret(newKey, secret),
          } satisfies CipherRecord;
        })),
      ]);

      await api.post('/security/pin/migrate-vault', {
        legacySalt: config.salt,
        legacyCheckCiphertext: config.checkCiphertext,
        dataKey,
        entries,
        tokens,
      });
      pinAccess.setVaultKey(newKey);
      pinAccess.setMigrationRequired(false);
      setMasterKey('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['vault-config'] }),
        qc.invalidateQueries({ queryKey: ['vault-items'] }),
        qc.invalidateQueries({ queryKey: ['authenticator-tokens'] }),
      ]);
    } catch (e: any) {
      setMigrationError(
        e?.response?.data?.error === 'VAULT_CHANGED'
          ? 'La bóveda cambió durante la migración. No se aplicaron cambios; recarga e inténtalo otra vez.'
          : e?.message || 'No se pudo migrar la bóveda. No se aplicaron cambios.',
      );
    } finally {
      setMigrationBusy(false);
      setMasterKey('');
    }
  }

  async function changePin(e: React.FormEvent) {
    e.preventDefault();
    setChangePinError('');
    if (newPin.length < 4 || newPin.length > 12 || /\s/u.test(newPin)) {
      setChangePinError('El PIN debe tener entre 4 y 12 caracteres y no contener espacios.');
      return;
    }
    if (newPin !== confirmPin) {
      setChangePinError('La confirmación del PIN no coincide.');
      return;
    }
    setChangePinBusy(true);
    try {
      const { data } = await api.post('/security/pin/change', { currentPin, newPin });
      sessionStorage.setItem('hypercloud-pin-token', data.pinToken);
      setChangePinOpen(false);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } catch (e: any) {
      setChangePinError(e?.response?.data?.error === 'INVALID_PIN'
        ? 'El PIN actual no coincide.'
        : e?.response?.data?.message || 'No se pudo cambiar el PIN.');
    } finally {
      setChangePinBusy(false);
    }
  }

  async function changeAccountPassword(e: React.FormEvent) {
    e.preventDefault();
    setChangePasswordError('');
    if (newPassword.length < 10) {
      setChangePasswordError('La contraseña nueva debe tener al menos 10 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setChangePasswordError('La confirmación no coincide.');
      return;
    }

    setChangePasswordBusy(true);
    try {
      const { data } = await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
      });
      localStorage.setItem('token', data.token);
      setChangePasswordOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e: any) {
      const code = e?.response?.data?.error;
      setChangePasswordError(code === 'INVALID_CREDENTIALS'
        ? 'La contraseña actual no coincide.'
        : code === 'PASSWORD_UNCHANGED'
          ? 'Elige una contraseña distinta.'
          : e?.response?.data?.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setChangePasswordBusy(false);
    }
  }

  if (configQ.isLoading) return <div role="status" className="glass rounded-2xl p-6 text-sm text-vault-muted"><span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/20 border-t-vault-primary align-[-2px]"/>Conectando con el servicio; puede tardar un minuto si se está activando. La bóveda no se modificará.</div>;
  if (configQ.isError) return (
    <section role="alert" className="glass rounded-2xl border-red-400/20 p-6">
      <h2 className="font-bold text-red-200">No se pudo comprobar la bóveda</h2>
      <p className="mt-2 text-sm text-vault-muted">La conexión tardó demasiado o el servicio no respondió. No se modificó ningún dato.</p>
      <button type="button" onClick={() => void configQ.refetch()} className="mt-4 rounded-xl border border-white/10 px-4 py-2 text-sm hover:border-vault-primary">Reintentar</button>
    </section>
  );

  if (migrationRequired) {
    return (
      <section className="glass mx-auto max-w-2xl rounded-2xl p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-amber-300/10 p-3 text-amber-200"><KeyRound size={22}/></span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[.18em] text-vault-primary">Accesos + 2FA</p>
            <h1 className="mt-1 text-xl font-black">Migrar la bóveda al PIN</h1>
            <p className="mt-2 text-sm leading-relaxed text-vault-muted">
              Para conservar tus accesos y códigos 2FA, introduce una sola vez la clave maestra anterior. Se usa en este navegador para descifrar y volver a cifrar tus registros; la clave maestra no se envía al servidor. Después de migrar, estas funciones se desbloquearán con tu PIN.
            </p>
          </div>
        </div>
        <form onSubmit={migrateLegacyVault} className="mt-5 space-y-3">
          <label className="block text-xs text-vault-muted">
            Clave maestra actual (solo esta vez)
            <input
              required
              type="password"
              autoComplete="current-password"
              value={masterKey}
              onChange={e => setMasterKey(e.target.value)}
              className={`${pinInput} mt-1`}
            />
          </label>
          {migrationError && <p role="alert" className="text-sm text-red-300">{migrationError}</p>}
          <button disabled={migrationBusy || !masterKey} className="flex min-h-11 w-full items-center justify-center rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
            {migrationBusy ? 'Migrando de forma segura…' : 'Migrar y continuar'}
          </button>
        </form>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-vault-primary/15 bg-white/[.025] p-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.18em] text-vault-primary">Accesos + 2FA</p>
          <p className="mt-1 text-xs text-vault-muted">Tu bóveda y tus códigos temporales, en una sola sección.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { setChangePasswordError(''); setChangePasswordOpen(true); }}
            className="flex min-h-9 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs text-vault-muted hover:border-vault-primary hover:text-vault-primary"
          >
            <LockKeyhole size={14}/> Cambiar contraseña
          </button>
          <button
            type="button"
            onClick={() => { setChangePinError(''); setChangePinOpen(true); }}
            className="flex min-h-9 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs text-vault-muted hover:border-vault-primary hover:text-vault-primary"
          >
            <KeyRound size={14}/> Cambiar PIN
          </button>
          <div role="tablist" aria-label="Accesos y autenticador" className="flex rounded-xl border border-white/10 bg-black/30 p-1">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'accesses'}
              onClick={() => select('accesses')}
              className={`flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold ${
                tab === 'accesses' ? 'bg-vault-primary text-black' : 'text-vault-muted hover:text-white'
              }`}
            >
              <KeyRound size={15}/> Accesos
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === '2fa'}
              onClick={() => select('2fa')}
              className={`flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold ${
                tab === '2fa' ? 'bg-vault-primary text-black' : 'text-vault-muted hover:text-white'
              }`}
            >
              <ShieldCheck size={15}/> 2FA
            </button>
          </div>
        </div>
      </div>
      {tab === '2fa' ? <AuthenticatorPage/> : <VaultPage/>}

      <Dialog open={changePinOpen} onClose={() => !changePinBusy && setChangePinOpen(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/80"/>
        <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
          <DialogPanel className="glass my-4 w-full max-w-md rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="text-xl font-bold">Cambiar PIN</DialogTitle>
              <button type="button" onClick={() => setChangePinOpen(false)} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted"><X size={18}/></button>
            </div>
            <p className="mt-2 text-sm text-vault-muted">El nuevo PIN se aplicará a Proyectos, VibeX y Accesos + 2FA.</p>
            <form onSubmit={changePin} className="mt-4 space-y-3">
              <label className="block text-xs text-vault-muted">
                PIN actual
                <input required type="password" autoComplete="current-password" minLength={4} maxLength={12} value={currentPin} onChange={e => setCurrentPin(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              <label className="block text-xs text-vault-muted">
                Nuevo PIN (4–12 caracteres)
                <input required type="password" autoComplete="new-password" minLength={4} maxLength={12} value={newPin} onChange={e => setNewPin(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              <label className="block text-xs text-vault-muted">
                Confirmar nuevo PIN
                <input required type="password" autoComplete="new-password" minLength={4} maxLength={12} value={confirmPin} onChange={e => setConfirmPin(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              {changePinError && <p role="alert" className="text-sm text-red-300">{changePinError}</p>}
              <button disabled={changePinBusy || !currentPin || !newPin || newPin !== confirmPin} className="min-h-11 w-full rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
                {changePinBusy ? 'Actualizando…' : 'Actualizar PIN'}
              </button>
            </form>
          </DialogPanel>
        </div>
      </Dialog>
      <Dialog open={changePasswordOpen} onClose={() => !changePasswordBusy && setChangePasswordOpen(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/80"/>
        <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
          <DialogPanel className="glass my-4 w-full max-w-md rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="text-xl font-bold">Cambiar contraseña</DialogTitle>
              <button type="button" onClick={() => setChangePasswordOpen(false)} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted"><X size={18}/></button>
            </div>
            <p className="mt-2 text-sm text-vault-muted">Actualiza la contraseña de tu cuenta de Hypercloud. Las demás sesiones se cerrarán; esta sesión seguirá abierta.</p>
            <form onSubmit={changeAccountPassword} className="mt-4 space-y-3">
              <label className="block text-xs text-vault-muted">
                Contraseña actual
                <input required type="password" autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              <label className="block text-xs text-vault-muted">
                Nueva contraseña (mín. 10 caracteres)
                <input required type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={e => setNewPassword(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              <label className="block text-xs text-vault-muted">
                Confirmar nueva contraseña
                <input required type="password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className={`${pinInput} mt-1`}/>
              </label>
              {changePasswordError && <p role="alert" className="text-sm text-red-300">{changePasswordError}</p>}
              <button disabled={changePasswordBusy || !currentPassword || !newPassword || newPassword !== confirmPassword} className="min-h-11 w-full rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
                {changePasswordBusy ? 'Actualizando…' : 'Actualizar contraseña'}
              </button>
            </form>
          </DialogPanel>
        </div>
      </Dialog>
    </div>
  );
}