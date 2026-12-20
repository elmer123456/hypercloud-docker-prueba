import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { Archive, Check, Copy, ExternalLink, Eye, EyeOff, KeyRound, Lock, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { api, getWithStartupRetry } from '../services/api';
import { decryptVaultSecret, emptyVaultSecret, encryptVaultSecret, type VaultSecret } from '../lib/vaultCrypto';
import { usePinAccess } from '../components/PinProtected';

type Entry = { id: string; serviceName: string; purpose: string; loginUrl: string | null; category: string; projectId: string | null; createdAt: string; updatedAt: string };
type Project = { id: string; name: string };
type Form = Omit<Entry, 'id' | 'createdAt' | 'updatedAt'> & VaultSecret;
const EMPTY_ENTRIES: Entry[] = [];
const EMPTY_PROJECTS: Project[] = [];
const categoryLabels: Record<string,string> = { development: 'Desarrollo', cloud: 'Nube', email: 'Correo', ai: 'IA', other: 'Otro' };
const categoryColors: Record<string,string> = { development: 'text-violet-300 bg-violet-400/10', cloud: 'text-sky-300 bg-sky-400/10', email: 'text-amber-300 bg-amber-400/10', ai: 'text-pink-300 bg-pink-400/10', other: 'text-white/70 bg-white/10' };
const input = 'focus-neon w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm';
const emptyForm = (): Form => ({ serviceName: '', purpose: '', loginUrl: '', category: 'development', projectId: '', ...emptyVaultSecret() });
const safeCopy = async (value: string) => { if (!value) return; try { await navigator.clipboard.writeText(value); } catch { alert('No se pudo copiar. Comprueba los permisos del navegador.'); } };

export function VaultPage() {
  const qc = useQueryClient();
  const pinAccess = usePinAccess();
  const configQ = useQuery({ queryKey: ['vault-config'], queryFn: async ({ signal }) => (await getWithStartupRetry('/vault/config', signal)).data as {configured:boolean;salt?:string|null;checkCiphertext?:string|null;wrappedKey?:boolean}, retry: false });
  const entriesQ = useQuery({ queryKey: ['vault-items'], queryFn: async ({ signal }) => (await getWithStartupRetry('/vault/items', signal)).data as Entry[], retry: false });
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: async ({ signal }) => (await getWithStartupRetry('/projects', signal)).data as Project[], retry: false });
  const key = pinAccess.vaultKey;
  const [unlockError, setUnlockError] = useState('');
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState<Record<string,VaultSecret>>({});
  const [ciphertexts, setCiphertexts] = useState<Record<string,string>>({});
  const [modal, setModal] = useState(false);
  const [editingId, setEditingId] = useState<string|null>(null);
  const [form, setForm] = useState<Form>(emptyForm());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [revealed, setRevealed] = useState<Record<string,boolean>>({});
  // Stable fallbacks prevent effects below from seeing a fresh [] on every render.
  const entries = entriesQ.data ?? EMPTY_ENTRIES;
  const projects = projectsQ.data ?? EMPTY_PROJECTS;
  const config = configQ.data;

  const closeEntryModal = () => { setModal(false); setForm(emptyForm()); };
  const lock = () => { setSecrets({}); setCiphertexts({}); setRevealed({}); closeEntryModal(); pinAccess.relock(); };
  useEffect(() => {
    if (!key) return;
    let timer = 0;
    const reset = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { setSecrets({}); setCiphertexts({}); setRevealed({}); setModal(false); setForm(emptyForm()); pinAccess.relock(); }, 5 * 60 * 1000); };
    const events: Array<keyof WindowEventMap> = ['pointerdown','keydown','touchstart'];
    events.forEach(e => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => { window.clearTimeout(timer); events.forEach(e => window.removeEventListener(e, reset)); };
  }, [key, pinAccess.relock]);

  useEffect(() => {
    let active = true;
    if (!key || !entriesQ.isSuccess) {
      setSecrets({});
      setCiphertexts({});
      setRevealed({});
      return () => { active = false; };
    }
    const loadSecrets = async () => {
      const nextSecrets: Record<string, VaultSecret> = {};
      const nextCiphers: Record<string, string> = {};
      await Promise.all(entries.map(async item => {
        try {
          const { data } = await api.get(`/vault/items/${item.id}/secret`);
          const secret = await decryptVaultSecret(key, data.encryptedPayload);
          nextCiphers[item.id] = data.encryptedPayload;
          nextSecrets[item.id] = secret;
        } catch {
          /* Keep unreadable records hidden rather than exposing partial data. */
        }
      }));
      if (active) {
        setSecrets(nextSecrets);
        setCiphertexts(nextCiphers);
      }
    };
    void loadSecrets();
    return () => { active = false; };
  }, [key, entries, entriesQ.isSuccess]);

  function beginCreate() { setEditingId(null); setForm(emptyForm()); setModal(true); }
  function beginEdit(item: Entry) { const secret = secrets[item.id]; if (!secret) return; setEditingId(item.id); setForm({ serviceName:item.serviceName, purpose:item.purpose, loginUrl:item.loginUrl||'', category:item.category, projectId:item.projectId||'', ...secret }); setModal(true); }
  async function saveEntry(e: React.FormEvent) {
    e.preventDefault(); if (!key) return;
    setBusy(true); setUnlockError('');
    try {
      const { serviceName,purpose,loginUrl,category,projectId,username,password,totpSecret,notes } = form;
      const encryptedPayload = await encryptVaultSecret(key,{username,password,totpSecret,notes});
      const body = { serviceName,purpose,loginUrl:loginUrl?.trim()||null,category,projectId:projectId||null,encryptedPayload };
      let savedId=editingId;
      if (editingId) await api.put(`/vault/items/${editingId}`,body);
      else { const {data}=await api.post('/vault/items',body); savedId=data.id; }
      if (savedId) { setSecrets(s=>({...s,[savedId!]:{username,password,totpSecret,notes}})); setCiphertexts(c=>({...c,[savedId!]:encryptedPayload})); }
      setModal(false); setForm(emptyForm()); await qc.invalidateQueries({queryKey:['vault-items']});
    } catch (e:any) { setUnlockError(e?.response?.data?.error==='INVALID_PROJECT'?'El proyecto relacionado no existe.':e?.response?.data?.message||'No se pudo guardar el acceso.'); }
    finally { setBusy(false); }
  }
  async function removeEntry(item: Entry) {
    if (!confirm(`¿Eliminar el acceso a ${item.serviceName}? Esta acción no se puede deshacer.`)) return;
    await api.delete(`/vault/items/${item.id}`); setSecrets(s=>{const n={...s};delete n[item.id];return n;}); setCiphertexts(c=>{const n={...c};delete n[item.id];return n;}); await qc.invalidateQueries({queryKey:['vault-items']});
  }
  async function exportBackup() {
    try {
      const loaded = await Promise.all(entries.map(async item => { const {data}=await api.get(`/vault/items/${item.id}/secret`); return {...item, encryptedPayload:data.encryptedPayload}; }));
      const blob = new Blob([JSON.stringify({format:'hyper-cloud-vault-backup',version:1,config:{salt:config?.salt,checkCiphertext:config?.checkCiphertext},entries:loaded},null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`hyper-cloud-accesos-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);
    } catch { setUnlockError('No se pudo descargar la copia cifrada.'); }
  }

  const visible = useMemo(()=>entries.filter(item=>{
    const matchFilter=filter==='all'||item.category===filter;
    const text=`${item.serviceName} ${item.purpose} ${secrets[item.id]?.username||''} ${projects.find(p=>p.id===item.projectId)?.name||''}`.toLowerCase();
    return matchFilter&&text.includes(search.trim().toLowerCase());
  }),[entries,filter,search,secrets,projects]);

  if (configQ.isLoading || entriesQ.isLoading) return <div role="status" className="glass rounded-2xl p-6 text-sm text-vault-muted"><span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/20 border-t-vault-primary align-[-2px]"/>Conectando con el servicio. Si se está activando, puede tardar un minuto; tus accesos no se modificarán.</div>;
  if (configQ.isError || entriesQ.isError) return (
    <section role="alert" className="glass rounded-2xl border-red-400/20 p-6">
      <h2 className="font-bold text-red-200">No se pudieron cargar los accesos</h2>
      <p className="mt-2 text-sm text-vault-muted">La conexión tardó demasiado o el servicio no respondió. Tu bóveda sigue intacta.</p>
      <button type="button" onClick={() => { void configQ.refetch(); void entriesQ.refetch(); }} className="mt-4 rounded-xl border border-white/10 px-4 py-2 text-sm hover:border-vault-primary">Reintentar</button>
    </section>
  );
  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-black"><KeyRound className="text-vault-primary"/>Accesos</h1><p className="mt-1 max-w-2xl text-sm text-vault-muted">Un registro por cada cuenta de servicio: GitHub personal, Render de Hypercloud, Neon, cron y correo. Guarda para qué sirve y a qué proyecto pertenece.</p></div>{key&&<div className="flex gap-2"><button onClick={exportBackup} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm hover:border-vault-primary"><Archive size={16}/>Copia cifrada</button><button onClick={lock} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm hover:border-vault-primary"><Lock size={16}/>Bloquear</button></div>}</div>
    {!key && <section className="glass rounded-2xl p-5"><div className="flex items-start gap-3"><div className="rounded-xl bg-vault-primary/10 p-3 text-vault-primary"><Lock size={20}/></div><div className="min-w-0 flex-1"><h2 className="text-lg font-bold">La bóveda está bloqueada</h2><p className="mt-1 text-sm text-vault-muted">Usa el PIN compartido para volver a desbloquear Accesos y 2FA.</p></div></div><button onClick={lock} className="mt-4 min-h-10 rounded-xl border border-white/10 px-4 text-sm hover:border-vault-primary">Volver al PIN</button></section>}
    {projectsQ.isError && <p role="alert" className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-100">No se pudo cargar la lista de proyectos; podrás consultar tus accesos y reintentar desde aquí. <button type="button" onClick={() => void projectsQ.refetch()} className="ml-1 underline">Reintentar</button></p>}
    {key&&<div className="flex flex-col gap-3 sm:flex-row"><label className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3"><Search size={16} className="text-vault-muted"/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar servicio, propósito o usuario" className="min-h-11 flex-1 bg-transparent text-sm outline-none"/></label><button onClick={beginCreate} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-vault-primary px-4 font-bold text-black"><Plus size={17}/>Nuevo acceso</button></div>}
    {key&&<div className="flex flex-wrap gap-2">{[['all','Todos'],...Object.entries(categoryLabels).map(([k,v])=>[k,v])].map(([k,label])=><button key={k} onClick={()=>setFilter(k)} className={`rounded-full border px-3 py-1.5 text-xs ${filter===k?'border-vault-primary bg-vault-primary/10 text-vault-primary':'border-white/10 text-vault-muted hover:text-white'}`}>{label}</button>)}</div>}
    {entries.length===0&&key&&<section className="glass rounded-2xl p-8 text-center"><KeyRound className="mx-auto text-vault-primary"/><h2 className="mt-3 font-bold">Tu organizador empieza aquí</h2><p className="mx-auto mt-1 max-w-md text-sm text-vault-muted">Prueba con una cuenta de GitHub o Render. Anota el propósito, por ejemplo «desplegar Hypercloud», y relaciónala con un proyecto.</p><button onClick={beginCreate} className="mt-4 rounded-xl bg-vault-primary px-4 py-2 font-bold text-black">Añadir primer acceso</button></section>}
    {entries.length>0&&!key&&<section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{entries.map(item=><article key={item.id} className="glass rounded-2xl p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">{item.serviceName}</h3><p className="mt-1 text-sm text-vault-muted">{item.purpose}</p></div><span className={`rounded-full px-2 py-1 text-[10px] ${categoryColors[item.category]||categoryColors.other}`}>{categoryLabels[item.category]||'Otro'}</span></div><p className="mt-3 flex items-center gap-2 text-xs text-vault-muted"><Lock size={13}/>Desbloquea para ver usuario y código 2FA</p></article>)}</section>}
    {key&&entries.length>0&&visible.length===0&&<p className="rounded-xl border border-white/10 p-6 text-center text-sm text-vault-muted">No encontré accesos con ese filtro.</p>}
    {key&&visible.length>0&&<section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visible.map(item=>{const secret=secrets[item.id];return <article key={item.id} className="glass min-w-0 rounded-2xl p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-lg font-bold">{item.serviceName}</h2><p className="mt-1 break-words text-sm text-vault-muted">{item.purpose}</p></div><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] ${categoryColors[item.category]||categoryColors.other}`}>{categoryLabels[item.category]||'Otro'}</span></div>
      {item.loginUrl&&<a href={item.loginUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs text-vault-primary hover:underline">Abrir inicio de sesión<ExternalLink size={12}/></a>}
      {secret&&<div className="mt-4 space-y-2 border-t border-white/10 pt-3">{secret.username&&<div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm" title={secret.username}>{secret.username}</span><button onClick={()=>safeCopy(secret.username)} aria-label="Copiar usuario" className="rounded p-1 text-vault-muted hover:text-vault-primary"><Copy size={15}/></button></div>}
       {secret.password&&<div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-sm">{revealed[item.id]?secret.password:'••••••••••••'}</span><button onClick={()=>setRevealed(s=>({...s,[item.id]:!s[item.id]}))} aria-label={revealed[item.id]?'Ocultar contraseña':'Mostrar contraseña'} className="rounded p-1 text-vault-muted hover:text-vault-primary">{revealed[item.id]?<EyeOff size={15}/>:<Eye size={15}/>}</button><button onClick={()=>safeCopy(secret.password)} aria-label="Copiar contraseña" className="rounded p-1 text-vault-muted hover:text-vault-primary"><Copy size={15}/></button></div>}
       {secret.notes&&<p className="whitespace-pre-wrap break-words rounded-lg bg-white/5 p-2 text-xs text-white/80">{secret.notes}</p>}
      </div>}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3"><div className="min-w-0 text-xs text-vault-muted">{item.projectId?`Proyecto: ${projects.find(p=>p.id===item.projectId)?.name||'vinculado'}`:'Sin proyecto'}</div><div className="flex gap-1"><button onClick={()=>beginEdit(item)} disabled={!secret} className="rounded-lg px-2 py-1 text-xs text-vault-primary disabled:opacity-40">Editar</button><button onClick={()=>void removeEntry(item)} aria-label="Eliminar acceso" className="rounded-lg p-1.5 text-vault-muted hover:text-vault-error"><Trash2 size={15}/></button></div></div>
     </article>})}</section>}
    <p className="flex items-start gap-2 text-xs text-vault-muted"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-vault-primary"/>La bóveda se bloquea tras 5 minutos sin actividad. Puedes descargar una exportación cifrada. La clave se entrega solo después de validar el PIN; configura un autenticador externo en la pantalla de PIN para recuperarlo si lo olvidas.</p>
    <Dialog open={modal} onClose={closeEntryModal} className="relative z-50"><div className="fixed inset-0 bg-black/80"/><div className="fixed inset-0 grid place-items-center overflow-y-auto p-4"><DialogPanel className="glass my-4 max-h-[95vh] w-full max-w-xl overflow-y-auto rounded-2xl p-5 sm:p-6"><div className="flex items-center justify-between"><DialogTitle className="text-xl font-bold">{editingId?'Editar acceso':'Nuevo acceso'}</DialogTitle><button onClick={closeEntryModal} aria-label="Cerrar" className="rounded-lg p-2 text-vault-muted hover:text-white"><X size={18}/></button></div><p className="mt-1 text-xs text-vault-muted">Usuario, contraseña y notas se cifran antes de guardarse. La clave se protege en el servidor y el contenido requiere el PIN; para los códigos temporales usa la pestaña 2FA.</p><form onSubmit={saveEntry} className="mt-4 space-y-3">
      <label className="block text-xs text-vault-muted">Servicio *<input required maxLength={100} value={form.serviceName} onChange={e=>setForm(f=>({...f,serviceName:e.target.value}))} placeholder="GitHub, Render, Neon…" className={`${input} mt-1 text-white`}/></label>
      <label className="block text-xs text-vault-muted">¿Para qué sirve? *<input required maxLength={300} value={form.purpose} onChange={e=>setForm(f=>({...f,purpose:e.target.value}))} placeholder="Desplegar Hypercloud · cuenta personal" className={`${input} mt-1 text-white`}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs text-vault-muted">Categoría<select value={form.category} onChange={e=>setForm(f=>({...f,category:e.target.value}))} className={`${input} mt-1 text-white`}>{Object.entries(categoryLabels).map(([k,v])=><option key={k} value={k} className="bg-black">{v}</option>)}</select></label><label className="block text-xs text-vault-muted">Proyecto<select value={form.projectId||''} onChange={e=>setForm(f=>({...f,projectId:e.target.value}))} className={`${input} mt-1 text-white`}><option value="" className="bg-black">Sin proyecto</option>{projects.map(p=><option key={p.id} value={p.id} className="bg-black">{p.name}</option>)}</select></label></div>
      <label className="block text-xs text-vault-muted">Enlace de inicio de sesión<input type="url" maxLength={500} value={form.loginUrl||''} onChange={e=>setForm(f=>({...f,loginUrl:e.target.value}))} placeholder="https://…" className={`${input} mt-1 text-white`}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs text-vault-muted">Usuario / correo<input maxLength={300} autoComplete="off" value={form.username} onChange={e=>setForm(f=>({...f,username:e.target.value}))} placeholder="Correo de esta cuenta" className={`${input} mt-1 text-white`}/></label><label className="block text-xs text-vault-muted">Contraseña<input maxLength={1000} type="password" autoComplete="new-password" value={form.password} onChange={e=>setForm(f=>({...f,password:e.target.value}))} placeholder="Contraseña de este servicio" className={`${input} mt-1 text-white`}/></label></div>
      <label className="block text-xs text-vault-muted">Nota privada<textarea maxLength={4000} rows={3} value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} placeholder="Recuperación, uso o contexto que te ayude a reconocerla" className={`${input} mt-1 resize-y text-white`}/></label>
      {unlockError&&<p className="text-sm text-vault-error">{unlockError}</p>}<button disabled={busy||!key} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-vault-primary font-bold text-black disabled:opacity-50">{busy?'Cifrando y guardando…':<><Check size={16}/>Guardar acceso</>}</button>
    </form></DialogPanel></div></Dialog>
  </div>;
}
