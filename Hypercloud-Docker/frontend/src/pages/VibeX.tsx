import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import {
  ArrowDownToLine, Check, ExternalLink, Github, Globe2, Pencil, Plus,
  ShieldAlert, Trash2, X, Braces, Monitor,
} from 'lucide-react';
import { api, getWithStartupRetry } from '../services/api';
import launcherTemplate from '../scripts/vibex-open-profiles.ps1?raw';

type Provider = 'NOTION' | 'GITHUB';
type Session = {
  id: string;
  provider: Provider;
  slot: number;
  label: string;
  targetUrl: string;
  projectId: string | null;
  project?: { id: string; name: string } | null;
};
type Project = { id: string; name: string };
type Form = { provider: Provider; slot: number; label: string; targetUrl: string; projectId: string };
type LauncherProfile = { slot: number; notionUrl: string; githubUrl: string };

const slots = [1, 2, 3, 4] as const;
const loginUrl: Record<Provider, string> = {
  NOTION: 'https://app.notion.com/login',
  GITHUB: 'https://github.com/login',
};
const blank = (provider: Provider, slot: number): Form => ({
  provider, slot, label: '', targetUrl: loginUrl[provider], projectId: '',
});
const input = 'focus-neon w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white';
const providerInfo = {
  NOTION: { name: 'Notion', Icon: Globe2, className: 'text-violet-300 bg-violet-400/10' },
  GITHUB: { name: 'GitHub', Icon: Github, className: 'text-white bg-white/10' },
};

function hostAllowed(provider: Provider, value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return provider === 'NOTION'
      ? host === 'notion.com' || host.endsWith('.notion.com')
        || host === 'notion.so' || host.endsWith('.notion.so')
        || host === 'notion.site' || host.endsWith('.notion.site')
      : host === 'github.com' || host.endsWith('.github.com');
  } catch {
    return false;
  }
}

function encodeUtf8Base64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function encodeUtf16LeBase64(value: string) {
  const bytes = new Uint8Array(value.length * 2);
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    bytes[i * 2] = code & 0xff;
    bytes[i * 2 + 1] = code >> 8;
  }
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function VibeXPage() {
  const qc = useQueryClient();
  const sessionsQ = useQuery({
    queryKey: ['vibex-sessions'],
    queryFn: async ({ signal }) => (await getWithStartupRetry<Session[]>('/vibex/sessions', signal)).data,
    retry: false,
  });
  const projectsQ = useQuery({
    queryKey: ['projects'],
    queryFn: async ({ signal }) => (await getWithStartupRetry<Project[]>('/projects', signal)).data,
    retry: false,
  });
  const sessions = sessionsQ.data || [];
  const projects = projectsQ.data || [];
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Session | null>(null);
  const [form, setForm] = useState<Form>(blank('NOTION', 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [launcherBusy, setLauncherBusy] = useState(false);
  const [launcherDownloaded, setLauncherDownloaded] = useState(false);
  const counts = useMemo(() => ({
    NOTION: sessions.filter(s => s.provider === 'NOTION').length,
    GITHUB: sessions.filter(s => s.provider === 'GITHUB').length,
  }), [sessions]);

  function openCreate(provider: Provider, slot: number) {
    if (sessions.some(s => s.provider === provider && s.slot === slot)) {
      const current = sessions.find(s => s.provider === provider && s.slot === slot)!;
      openEdit(current);
      return;
    }
    setEditing(null);
    setForm(blank(provider, slot));
    setError('');
    setModal(true);
  }

  function openEdit(session: Session) {
    setEditing(session);
    setForm({
      provider: session.provider,
      slot: session.slot,
      label: session.label,
      targetUrl: session.targetUrl,
      projectId: session.projectId || '',
    });
    setError('');
    setModal(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    if (!hostAllowed(form.provider, form.targetUrl)) {
      setBusy(false);
      setError('El enlace debe ser HTTPS y pertenecer a Notion o GitHub, según el servicio.');
      return;
    }
    try {
      const payload = { ...form, projectId: form.projectId || null };
      if (editing) await api.put(`/vibex/sessions/${editing.id}`, payload);
      else await api.post('/vibex/sessions', payload);
      setModal(false);
      await qc.invalidateQueries({ queryKey: ['vibex-sessions'] });
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo guardar la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(session: Session) {
    if (!confirm(`¿Quitar la cuenta «${session.label}» del perfil? No se borrará la sesión de Chrome.`)) return;
    await api.delete(`/vibex/sessions/${session.id}`);
    await qc.invalidateQueries({ queryKey: ['vibex-sessions'] });
  }

  function downloadLauncher() {
    setLauncherBusy(true);
    setNotice('');
    try {
      const profiles: LauncherProfile[] = slots.map(slot => ({
        slot,
        notionUrl: sessions.find(s => s.provider === 'NOTION' && s.slot === slot)?.targetUrl || loginUrl.NOTION,
        githubUrl: sessions.find(s => s.provider === 'GITHUB' && s.slot === slot)?.targetUrl || loginUrl.GITHUB,
      }));
      const encoded = encodeUtf8Base64(JSON.stringify(profiles));
      const script = launcherTemplate.replace('__PROFILE_CONFIG_BASE64_VALUE__', encoded);
      if (script === launcherTemplate || script.includes('__PROFILE_CONFIG_BASE64_VALUE__')) {
        throw new Error('No se pudo preparar el lanzador.');
      }
      const payload = encodeUtf16LeBase64(script);
      const batchLines = [
        '@echo off',
        'setlocal EnableExtensions EnableDelayedExpansion',
        'set "VIBEX_PAYLOAD="',
      ];
      for (let offset = 0; offset < payload.length; offset += 900) {
        batchLines.push(`set "VIBEX_PAYLOAD=!VIBEX_PAYLOAD!${payload.slice(offset, offset + 900)}"`);
      }
      batchLines.push(
        'powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference=\'Stop\'; try { $source = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($env:VIBEX_PAYLOAD)); Invoke-Expression $source; exit 0 } catch { Write-Host (\'No se pudo iniciar VibeX: \' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"',
        'set "VIBEX_EXIT=%ERRORLEVEL%"',
        'if not "%VIBEX_EXIT%"=="0" (',
        '  echo.',
        '  echo El lanzador se detuvo. Revisa el error anterior y vuelve a intentarlo.',
        '  pause',
        ')',
        'exit /b %VIBEX_EXIT%',
        '',
      );
      const file = new Blob([batchLines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'HyperCloud-VibeX-Perfiles.bat';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setLauncherDownloaded(true);
      setNotice('Lanzador .bat descargado. Ábrelo con doble clic en Windows; no necesitas cambiar la directiva de PowerShell. Abrirá cuatro perfiles de Chrome, cada uno con Notion y GitHub, en una cuadrícula 2 × 2.');
    } catch (e: any) {
      setNotice(e?.message || 'No se pudo descargar el lanzador.');
    } finally {
      setLauncherBusy(false);
    }
  }

  if (sessionsQ.isLoading) {
    return <div role="status" className="glass rounded-2xl p-6 text-sm text-vault-muted"><span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/20 border-t-vault-primary align-[-2px]"/>Cargando VibeX…</div>;
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black">
            <span className="grid h-8 w-8 place-items-center rounded-full border border-vault-primary/60 text-vault-primary">
              <Braces size={18} strokeWidth={2}/>
            </span>
            VibeX
            <span className="rounded-full border border-amber-300/40 bg-amber-300/10 px-2 py-1 text-[10px] font-bold uppercase tracking-[.16em] text-amber-200">Beta</span>
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-vault-muted">
            Cuatro perfiles Chrome independientes, cada uno con una cuenta de Notion y otra de GitHub.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadLauncher}
          disabled={launcherBusy}
          className="flex min-h-10 items-center gap-2 rounded-xl bg-vault-primary px-3 font-bold text-black disabled:opacity-50"
        >
          {launcherDownloaded ? <Check size={16}/> : <ArrowDownToLine size={16}/>}
          {launcherBusy ? 'Preparando…' : 'Descargar lanzador .bat para Windows'}
        </button>
      </header>

      {sessionsQ.isError && (
        <div role="alert" className="rounded-xl border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-200">
          No se pudieron cargar las cuentas de VibeX. <button type="button" onClick={() => void sessionsQ.refetch()} className="ml-1 underline">Reintentar</button>
        </div>
      )}
      {projectsQ.isError && (
        <div role="alert" className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-100">
          No se pudo cargar la lista de proyectos. <button type="button" onClick={() => void projectsQ.refetch()} className="ml-1 underline">Reintentar</button>
        </div>
      )}

      <div className="glass flex items-start gap-3 rounded-2xl p-4 text-xs leading-relaxed text-vault-muted">
        <ShieldAlert size={17} className="mt-0.5 shrink-0 text-amber-300"/>
        <p>
          El lanzador .bat crea cuatro perfiles locales e independientes de Chrome en una cuadrícula 2 × 2. Cada perfil abre dos pestañas (Notion y GitHub) y conserva sus sesiones por separado. Inicia sesión manualmente la primera vez. El panel muestra el usuario que escribas para cada servicio; por seguridad, la web no lee la identidad ni las cookies de otros sitios y nunca recibe tus contraseñas.
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-xl border border-vault-primary/20 bg-vault-primary/5 p-3 text-sm text-vault-primary">
          {notice}
          <button onClick={() => setNotice('')} className="ml-2 underline">Cerrar</button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {slots.map(slot => (
          <section key={slot} className="glass rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-vault-primary/10 text-vault-primary">
                  <Monitor size={20}/>
                </span>
                <div>
                  <h2 className="font-bold">Perfil Chrome {slot}</h2>
                  <p className="text-xs text-vault-muted">Sesiones aisladas de las demás</p>
                </div>
              </div>
              <span className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] text-vault-muted">
                {(['NOTION', 'GITHUB'] as Provider[]).filter(provider => sessions.some(s => s.provider === provider && s.slot === slot)).length}/2 cuentas
              </span>
            </div>

            <div className="mt-4 space-y-2">
              {(['NOTION', 'GITHUB'] as Provider[]).map(provider => {
                const session = sessions.find(s => s.provider === provider && s.slot === slot);
                const info = providerInfo[provider];
                const Icon = info.Icon;
                return (
                  <div key={provider} className="rounded-xl border border-white/10 bg-white/[.025] p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${info.className}`}>
                          <Icon size={16}/>
                        </span>
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-[.16em] text-vault-muted">{info.name}</p>
                          <p className="truncate text-sm font-semibold">{session?.label || 'Usuario sin configurar'}</p>
                          <p className="mt-1 truncate text-[11px] text-vault-muted">
                            {session?.project?.name ? `Proyecto: ${session.project.name}` : session ? 'Sin proyecto relacionado' : 'Añade el nombre de usuario que quieres identificar'}
                          </p>
                        </div>
                      </div>
                      {session ? (
                        <div className="flex shrink-0 gap-1">
                          <button onClick={() => openEdit(session)} aria-label={`Editar usuario de ${info.name}`} className="rounded-lg p-2 text-vault-muted hover:text-vault-primary">
                            <Pencil size={15}/>
                          </button>
                          <button onClick={() => void remove(session)} aria-label={`Quitar usuario de ${info.name}`} className="rounded-lg p-2 text-vault-muted hover:text-red-300">
                            <Trash2 size={15}/>
                          </button>
                        </div>
                      ) : (
                        <button onClick={() => openCreate(provider, slot)} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2.5 text-xs hover:border-vault-primary">
                          <Plus size={14}/> Añadir
                        </button>
                      )}
                    </div>
                    {session && (
                      <a href={session.targetUrl} target="_blank" rel="noreferrer" className="mt-2 flex items-center gap-1 truncate text-[11px] text-vault-muted hover:text-vault-primary">
                        <ExternalLink size={12} className="shrink-0"/> {session.targetUrl}
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <p className="text-xs text-vault-muted">
        Configuradas: Notion {counts.NOTION}/4 · GitHub {counts.GITHUB}/4. Puedes completar las cuentas luego; las entradas vacías abrirán la página de inicio de sesión.
      </p>

      <Dialog open={modal} onClose={() => !busy && setModal(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/80"/>
        <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
          <DialogPanel className="glass my-4 max-h-[95vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <DialogTitle className="text-xl font-bold">
                {editing ? 'Editar cuenta' : `Perfil Chrome ${form.slot} · ${providerInfo[form.provider].name}`}
              </DialogTitle>
              <button onClick={() => setModal(false)} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted"><X size={18}/></button>
            </div>
            <form onSubmit={save} className="mt-4 space-y-3">
              <label className="block text-xs text-vault-muted">
                Usuario de {providerInfo[form.provider].name}
                <input
                  required
                  maxLength={100}
                  value={form.label}
                  onChange={e => setForm(f => ({ ...f, label: e.target.value }))}
                  placeholder={form.provider === 'NOTION' ? 'usuario o correo visible' : 'usuario de GitHub'}
                  className={`${input} mt-1`}
                />
              </label>
              <label className="block text-xs text-vault-muted">
                Enlace inicial o destino
                <input
                  required
                  type="url"
                  maxLength={500}
                  value={form.targetUrl}
                  onChange={e => setForm(f => ({ ...f, targetUrl: e.target.value }))}
                  placeholder={form.provider === 'NOTION' ? loginUrl.NOTION : 'https://github.com/usuario'}
                  className={`${input} mt-1`}
                />
                <small className="mt-1 block">Usa la página de inicio de sesión o un destino HTTPS del servicio.</small>
              </label>
              <label className="block text-xs text-vault-muted">
                Proyecto relacionado
                <select value={form.projectId} onChange={e => setForm(f => ({ ...f, projectId: e.target.value }))} className={`${input} mt-1`}>
                  <option value="" className="bg-black">Sin proyecto</option>
                  {projects.map(p => <option key={p.id} value={p.id} className="bg-black">{p.name}</option>)}
                </select>
              </label>
              {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
              <button disabled={busy} className="flex min-h-11 w-full items-center justify-center rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">
                {busy ? 'Guardando…' : 'Guardar cuenta'}
              </button>
            </form>
          </DialogPanel>
        </div>
      </Dialog>
    </div>
  );
}