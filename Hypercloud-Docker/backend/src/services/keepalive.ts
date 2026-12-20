import {prisma} from '../lib.js';import {driverFor} from './providers/index.js';
export const HEARTBEAT='.hyper-cloud-keepalive.txt';const OLD_HEARTBEAT='.drime-vault-keepalive.txt';
export const isHeartbeat=(name:string)=>name===HEARTBEAT||name===OLD_HEARTBEAT;
const DAY=86400000;const ACT_DAYS=Number(process.env.KEEPALIVE_DAYS||7),LOGIN_DAYS=Number(process.env.KEEPALIVE_LOGIN_DAYS||20),REMIND_DAYS=150;
async function notify(accountId:string,title:string,message:string,days:number){const u=await prisma.drimeAccount.findUnique({where:{id:accountId},select:{user:{select:{notifyKeepalive:true}}}});if(u&&!u.user.notifyKeepalive)return;const exists=await prisma.notification.findFirst({where:{accountId,type:'KEEPALIVE',title,createdAt:{gte:new Date(Date.now()-days*DAY)}}});if(!exists)await prisma.notification.create({data:{accountId,type:'KEEPALIVE',title,message}});}
/** Mantiene activa una cuenta: verifica credenciales, escribe un archivo-latido (reemplazando el anterior) y, si es posible, inicia sesión de verdad. */
export async function keepAlive(accountId:string,force=false){const a=await prisma.drimeAccount.findUniqueOrThrow({where:{id:accountId}});const now=Date.now();const out:{activity?:boolean;login?:boolean;error?:string}={};
 const canLogin=a.provider==='DRIME'?!!a.drimePassword:a.provider!=='GDRIVE';
 try{const d=driverFor(a);
  if(force||!a.lastActivityAt||now-a.lastActivityAt.getTime()>ACT_DAYS*DAY){await prisma.drimeAccount.update({where:{id:a.id},data:{lastKeepaliveAttemptAt:new Date()}});await d.identity();
   const body=Buffer.from(`Archivo de actividad de Hyper Cloud. No lo borres.\nÚltima actividad: ${new Date().toISOString()}\n`);
   const f=await d.uploadSimple(body,HEARTBEAT,'text/plain',null);
   if(a.keepaliveEntryId&&a.keepaliveEntryId!==f.id){try{await d.remove(a.keepaliveEntryId,false,true);}catch{}}
   await prisma.drimeAccount.update({where:{id:a.id},data:{lastActivityAt:new Date(),keepaliveEntryId:f.id,keepaliveError:null}});out.activity=true;}
  if(canLogin&&d.login&&(force||!a.lastLoginAt||now-a.lastLoginAt.getTime()>LOGIN_DAYS*DAY)){await d.login();await prisma.drimeAccount.update({where:{id:a.id},data:{lastLoginAt:new Date(),keepaliveError:null}});out.login=true;}
  if(a.provider==='DRIME'&&!a.drimePassword){const ref=(a.lastLoginAt||a.createdAt).getTime();if(now-ref>REMIND_DAYS*DAY)await notify(a.id,'Recordatorio de inicio de sesión',`Entra una vez en app.drime.cloud con ${a.email} (${a.name}) o activa el «Inicio de sesión automático» para que Drime no la considere inactiva.`,30);}
 }catch(e:any){const st=e?.response?.status||e?.status;const msg=e?.code==='CREDENTIALS'?e.message:st===401||st===403?'credenciales rechazadas':st===422?'contraseña incorrecta o verificación requerida':String(st||e?.message||'error');out.error=msg;
  await prisma.drimeAccount.update({where:{id:a.id},data:{keepaliveError:msg}});await notify(a.id,'Mantenimiento de cuenta fallido',`No se pudo mantener activa ${a.name}: ${msg}.`,1);}
 return out;}
export async function keepAliveAll(){const list=await prisma.drimeAccount.findMany({where:{isActive:true,keepaliveEnabled:true},select:{id:true}});for(const a of list){try{await keepAlive(a.id);}catch(e){console.error('keepalive',e);}}}
