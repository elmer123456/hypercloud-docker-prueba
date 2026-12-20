import {prisma} from '../lib.js';import {Entry} from './drimeClient.js';import type {Driver} from './providers/common.js';import {detectType} from '../workers/syncAccount.js';
export const joinPath=(path:string,name:string)=>(path==='/'?'':path)+'/'+name;
export function cleanPath(p?:string|null){const segs=String(p||'').split(/[\\/]+/).map(s=>s.trim()).filter(s=>s&&s!=='.'&&s!=='..');return segs.length?'/'+segs.join('/'):'/';}
const locks=new Map<string,Promise<unknown>>();
async function withLock<T>(key:string,fn:()=>Promise<T>):Promise<T>{const prev=locks.get(key)||Promise.resolve();let done!:()=>void;const p=new Promise<void>(r=>done=r);const chain=prev.then(()=>p);locks.set(key,chain);await prev.catch(()=>{});try{return await fn();}finally{done();if(locks.get(key)===chain)locks.delete(key);}}
export async function saveEntry(accountId:string,e:Entry,folderPath:string){const isFolder=e.type==='folder';const h=e.hash||Buffer.from(`${e.id}|`).toString('base64url');const data={fileName:e.name,extension:isFolder?null:(e.extension||(e.name.includes('.')?e.name.split('.').pop()!.toLowerCase():null)),mimeType:isFolder?'folder':(e.mime||null),fileType:detectType(e) as any,size:BigInt(Math.max(0,Math.round(Number(e.file_size||0)))),folderPath,downloadUrl:`/file-entries/download/${encodeURIComponent(h)}`,uploadedAt:new Date(e.updated_at||e.created_at||Date.now())};
 return prisma.file.upsert({where:{accountId_drimeFileId:{accountId,drimeFileId:String(e.id)}},create:{accountId,drimeFileId:String(e.id),...data},update:data,include:{tags:{include:{tag:true}},account:{select:{id:true,name:true}}}});}
/** Devuelve el id de Drime de la carpeta `path` en la cuenta, creándola (con sus padres) si no existe. null = raíz. */
export async function ensureFolder(accountId:string,client:Driver,path:string):Promise<string|null>{path=cleanPath(path);if(path==='/')return null;
 return withLock(`${accountId}:${path}`,async()=>{const segs=path.split('/').filter(Boolean);let parent:string|null=null,cur='/';
  for(const seg of segs){const row=await prisma.file.findFirst({where:{accountId,mimeType:'folder',folderPath:cur,fileName:seg},select:{drimeFileId:true}});
   if(row)parent=row.drimeFileId;else{let e=await client.findChild(seg,parent);if(!e)e=await client.createFolder(seg,parent);if(!e?.id)throw new Error('FOLDER_CREATE_FAILED');e.type='folder';await saveEntry(accountId,e,cur);parent=String(e.id);}
   cur=joinPath(cur,seg);}
  return parent;});}
