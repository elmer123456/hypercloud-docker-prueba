import {useState} from 'react';import {useQueryClient} from '@tanstack/react-query';import {Plus,Trash2,CheckCircle2,AlertCircle,Loader2,ExternalLink} from 'lucide-react';import {api} from '../services/api';import {errorMessage} from '../lib/format';import {PROVIDERS} from './ConnectCloud';
type Row={key:string;p:string;name:string;email:string;secret:string;status:'idle'|'busy'|'ok'|'error';msg?:string};
const field='focus-neon w-full rounded-lg bg-white/5 p-2 text-sm';
const mk=(p:string):Row=>({key:Math.random().toString(36).slice(2),p,name:'',email:'',secret:'',status:'idle'});
/** Añadir cuentas en lote: una fila por cuenta (Drime, Google Drive, MEGA, pCloud). */
export function BulkConnect({onBack,onDone,googleOn,pcloudOAuth}:{onBack:()=>void;onDone:()=>void;googleOn:boolean;pcloudOAuth?:boolean}){const qc=useQueryClient(),[rows,setRows]=useState<Row[]>([mk('MEGA')]),[running,setRunning]=useState(false);
 const upd=(k:string,x:Partial<Row>)=>setRows(r=>r.map(y=>y.key===k?{...y,...x}:y));
 const ready=(r:Row)=>r.p==='GDRIVE'||(r.p==='DRIME'?!!r.secret:!!r.email.trim()&&!!r.secret);
 const refresh=()=>{for(const ms of [0,3000,8000,15000])setTimeout(()=>{qc.invalidateQueries({queryKey:['accounts']});qc.invalidateQueries({queryKey:['files']});},ms);};
 async function connect(r:Row){upd(r.key,{status:'busy',msg:''});try{
  if(r.p==='DRIME')await api.post('/accounts',{name:r.name||'Drime',apiToken:r.secret});
  else await api.post(`/clouds/${r.p==='MEGA'?'mega':'pcloud'}`,{name:r.name||undefined,email:r.email.trim(),password:r.secret});
  upd(r.key,{status:'ok',secret:'',msg:'Conectada'});return true;}catch(e){upd(r.key,{status:'error',msg:errorMessage(e)});return false;}}
 async function google(r:Row){const w=window.open('about:blank','_blank');upd(r.key,{status:'busy',msg:''});try{const {data}=await api.post(r.p==='PCLOUD'?'/clouds/pcloud/start':'/clouds/google/start',{name:r.name});if(w)w.location.href=data.url;else location.href=data.url;upd(r.key,{status:'ok',msg:`Se abrió ${r.p==='PCLOUD'?'pCloud':'Google'}: inicia sesión y autoriza. Al terminar, vuelve aquí.`});}catch(e){w?.close();upd(r.key,{status:'error',msg:errorMessage(e)});}}
 async function all(){setRunning(true);for(const r of rows)if(r.p!=='GDRIVE'&&r.status!=='ok'&&ready(r))await connect(r);setRunning(false);refresh();}
 const pending=rows.filter(r=>r.p!=='GDRIVE'&&r.status!=='ok'&&ready(r)).length;
 return <>
  <p className="mt-2 text-sm text-vault-muted">Añade una fila por cuenta, rellena sus datos y pulsa «Conectar todas». Las de Google Drive se abren una a una con «Abrir Google». Los datos se guardan cifrados (AES‑256).</p>
  <div className="mt-4 max-h-[50vh] space-y-3 overflow-y-auto pr-1">{rows.map((r,i)=><div key={r.key} className={`rounded-xl border p-3 ${r.status==='ok'?'border-vault-primary/60':r.status==='error'?'border-vault-error/60':'border-white/10'}`}>
   <div className="mb-2 flex items-center gap-2"><span className="text-xs text-vault-muted">{i+1}.</span><select value={r.p} disabled={r.status==='ok'} onChange={e=>upd(r.key,{p:e.target.value,status:'idle',msg:''})} className="rounded-lg bg-white/5 p-1.5 text-sm">{Object.entries(PROVIDERS).map(([k,v])=><option key={k} value={k} disabled={k==='GDRIVE'&&!googleOn} className="bg-black">{v.label}</option>)}</select>
    <input value={r.name} disabled={r.status==='ok'} onChange={e=>upd(r.key,{name:e.target.value})} placeholder="Nombre (opcional)" className={`${field} flex-1`}/>
    <button onClick={()=>setRows(x=>x.filter(y=>y.key!==r.key))} aria-label="Quitar" className="p-1 text-vault-muted hover:text-vault-error"><Trash2 size={16}/></button></div>
   {r.status!=='ok'&&(r.p==='DRIME'?<input value={r.secret} onChange={e=>upd(r.key,{secret:e.target.value})} placeholder="Token API de Drime" type="password" autoComplete="off" className={field}/>
    :r.p==='GDRIVE'?null:<div className="grid gap-2 sm:grid-cols-2"><input value={r.email} onChange={e=>upd(r.key,{email:e.target.value})} placeholder="Correo" type="email" autoComplete="off" className={field}/><input value={r.secret} onChange={e=>upd(r.key,{secret:e.target.value})} placeholder="Contraseña" type="password" autoComplete="new-password" className={field}/></div>)}
   <div className="mt-2 flex items-center gap-2 text-xs">{r.status==='busy'&&<Loader2 size={14} className="animate-spin text-vault-primary"/>}{r.status==='ok'&&<CheckCircle2 size={14} className="text-vault-primary"/>}{r.status==='error'&&<AlertCircle size={14} className="text-vault-error"/>}<span className={`flex-1 ${r.status==='error'?'text-vault-error':'text-vault-muted'}`}>{r.msg}</span>
    {r.p==='GDRIVE'?<button onClick={()=>google(r)} className="flex items-center gap-1 rounded-lg border border-vault-primary/60 px-2 py-1 text-vault-primary"><ExternalLink size={13}/>Abrir Google</button>
     :r.status!=='ok'&&<>{r.p==='PCLOUD'&&pcloudOAuth&&<button onClick={()=>google(r)} className="flex items-center gap-1 rounded-lg border border-[#17BED0] px-2 py-1 text-[#17BED0]"><ExternalLink size={13}/>Abrir pCloud</button>}<button disabled={!ready(r)||r.status==='busy'} onClick={async()=>{await connect(r);refresh();}} className="rounded-lg border border-vault-primary/60 px-2 py-1 text-vault-primary disabled:opacity-40">Conectar</button></>}</div>
  </div>)}</div>
  <div className="mt-3 flex flex-wrap gap-2">{Object.entries(PROVIDERS).map(([k,v])=><button key={k} disabled={k==='GDRIVE'&&!googleOn} onClick={()=>setRows(x=>[...x,mk(k)])} className="flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-xs hover:border-vault-primary disabled:opacity-40"><Plus size={12}/>{v.label}</button>)}</div>
  <button disabled={running||!pending} onClick={all} className="mt-4 w-full rounded-xl bg-vault-primary p-3 font-bold text-black disabled:opacity-50">{running?'Conectando…':`Conectar todas${pending?` (${pending})`:''}`}</button>
  <div className="mt-2 flex gap-2"><button onClick={onBack} className="flex-1 p-2 text-sm text-vault-muted hover:text-white">← Volver</button><button onClick={()=>{refresh();onDone();}} className="flex-1 p-2 text-sm text-vault-muted hover:text-white">Cerrar</button></div></>;}
