import {useQuery,useQueryClient} from '@tanstack/react-query';import {useState} from 'react';import {api} from '../services/api';import {useAccounts} from '../hooks/useAccounts';import {ProviderBadge} from '../components/ConnectCloud';import {bytes,percent,errorMessage} from '../lib/format';import {LoginSecuritySettings} from '../components/LoginSecuritySettings';import {clearFastReadCache} from '../lib/fastReadCache';import {revokePinSession} from '../components/PinProtected';
export const pref=(k:string,d=true)=>{const v=localStorage.getItem(`hc.${k}`);return v===null?d:v==='1';};
function Check({on,label,desc,onChange,disabled}:{on:boolean;label:string;desc?:string;onChange:(v:boolean)=>void;disabled?:boolean}){return <label className={`flex cursor-pointer items-start gap-3 rounded-xl p-2 hover:bg-white/5 ${disabled?'opacity-50':''}`}><input type="checkbox" checked={on} disabled={disabled} onChange={e=>onChange(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[#39FF14]"/><span><b className="block text-sm">{label}</b>{desc&&<span className="text-xs text-vault-muted">{desc}</span>}</span></label>;}
const Card=({title,children}:{title:string;children:any})=><section className="glass mb-5 rounded-2xl p-5"><h2 className="mb-3 text-lg font-bold text-vault-primary">{title}</h2>{children}</section>;
export function SettingsPage(){const qc=useQueryClient(),{data:accounts=[]}=useAccounts(),s=useQuery({queryKey:['upload-settings'],queryFn:async()=>(await api.get('/accounts/settings')).data}),[,force]=useState(0),[th,setTh]=useState<number|null>(null);
 const save=async(body:any)=>{try{await api.put('/accounts/settings',body);await qc.invalidateQueries({queryKey:['upload-settings']});qc.invalidateQueries({queryKey:['accounts']});}catch(e){alert(errorMessage(e));}};
 const acc=async(id:string,body:any)=>{qc.setQueryData(['accounts'],(old:any)=>old?.map((a:any)=>a.id===id?{...a,...body}:a));try{await api.patch(`/accounts/${id}`,body);}catch(e){alert(errorMessage(e));}qc.invalidateQueries({queryKey:['accounts']});};
 const local=(k:string,v:boolean)=>{localStorage.setItem(`hc.${k}`,v?'1':'0');force(x=>x+1);};
 const d=s.data||{},t=th??d.uploadThreshold??95;
 return <div><h1 className="mb-5 text-2xl font-bold">Configuración</h1>
  <Card title="Cuentas">{accounts.length===0&&<p className="text-sm text-vault-muted">Aún no conectas ninguna nube.</p>}
   <div className="grid gap-4 md:grid-cols-2">{accounts.map((a:any)=><div key={a.id} className="rounded-xl border border-white/10 p-3">
    <div className="mb-2 flex items-center gap-2"><ProviderBadge p={a.provider}/><b className="truncate">{a.name}</b><span className="ml-auto text-xs text-vault-muted">{bytes(a.usedSpace)} / {bytes(a.totalSpace)} · {Math.round(percent(a.usedSpace,a.totalSpace))}%</span></div>
    <Check on={a.isActive} label="Cuenta activa (sincronizar)" desc="Si la desactivas, deja de sincronizarse y no recibe subidas; sus archivos ya listados siguen visibles." onChange={v=>acc(a.id,{isActive:v})}/>
    <Check on={a.allowUploads} disabled={!a.isActive} label="Usar para guardar archivos nuevos" desc="Desactívalo para usar la cuenta solo para ver y descargar, sin llenarla." onChange={v=>acc(a.id,{allowUploads:v})}/>
    <Check on={a.keepaliveEnabled} label="Registrar actividad automática" desc="Sube cada semana un pequeño archivo de actividad (y entra si hay inicio automático) para que la nube no la considere inactiva." onChange={v=>acc(a.id,{keepaliveEnabled:v})}/>
    {(a.provider||'DRIME')==='DRIME'&&<p className="px-2 text-xs text-vault-muted">Inicio de sesión automático: <b className={a.autoLogin?'text-vault-primary':''}>{a.autoLogin?'activado':'desactivado'}</b> (cámbialo en el menú ⋮ de la cuenta, en Inicio).</p>}
   </div>)}</div></Card>
  <Card title="Subidas">
   <label className="block text-sm">Llenar cada cuenta hasta el <b className="text-vault-primary">{t}%</b></label><input type="range" min={80} max={98} value={t} onChange={e=>setTh(Number(e.target.value))} onPointerUp={()=>save({uploadThreshold:t})} onKeyUp={()=>save({uploadThreshold:t})} className="mt-2 w-full accent-[#39FF14]"/>
   <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">{[['fill','Llenar en orden','Usa una cuenta hasta el límite y pasa a la siguiente. Mantiene juntas las carpetas.'],['balance','Equilibrar','Cada archivo va a la cuenta con más espacio libre.']].map(([v,l,x])=><button key={v} onClick={()=>save({uploadStrategy:v})} className={`rounded-xl border p-3 text-left ${(d.uploadStrategy||'fill')===v?'border-vault-primary bg-vault-primary/10':'border-white/10'}`}><b>{l}</b><span className="block text-xs text-vault-muted">{x}</span></button>)}</div></Card>
  <Card title="Notificaciones">
   <Check on={d.notifySpace??true} label="Avisos de espacio" desc="Avisar cuando una cuenta pase del 75% o se bloquee por estar llena." onChange={v=>save({notifySpace:v})}/>
   <Check on={d.notifyKeepalive??true} label="Avisos de mantenimiento" desc="Avisar si falla el registro de actividad o el inicio de sesión automático." onChange={v=>save({notifyKeepalive:v})}/></Card>
  <LoginSecuritySettings/>
  <Card title="Aplicación (este dispositivo)">
   <Check on={pref('confirmDelete')} label="Confirmar antes de eliminar" onChange={v=>local('confirmDelete',v)}/>
   <Check on={pref('autoplay',false)} label="Reproducir videos y audio automáticamente al abrirlos" desc="Desactivado por defecto para evitar iniciar la reproducción antes de que el vídeo haya almacenado suficiente contenido." onChange={v=>local('autoplay',v)}/>
   <button onClick={async()=>{await revokePinSession();clearFastReadCache();localStorage.removeItem('token');window.location.replace('/');}} className="mt-3 rounded-xl border border-vault-error/50 px-4 py-2 text-sm text-vault-error">Cerrar sesión</button></Card>
 </div>;}
