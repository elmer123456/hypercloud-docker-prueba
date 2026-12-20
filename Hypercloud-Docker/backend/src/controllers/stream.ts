import {Router} from 'express';import {prisma} from '../lib.js';import {driverFor} from '../services/providers/index.js';import {verifyFile} from '../services/streamLinks.js';
import {isVirtualStorage,streamVirtualStorage} from '../services/virtualStorage.js';
export const streamRouter=Router();
// Caché LRU en memoria para miniaturas (evita pedirlas a Drime cada vez que se refresca la cuadrícula).
const MAX=48*1024*1024;let used=0;const cache=new Map<string,{type:string;data:Buffer}>();const miss=new Map<string,number>();
function put(k:string,v:{type:string;data:Buffer}){if(v.data.length>4*1024*1024)return;const old=cache.get(k);if(old){used-=old.data.length;cache.delete(k);}cache.set(k,v);used+=v.data.length;while(used>MAX){const first=cache.keys().next().value as string;used-=cache.get(first)!.data.length;cache.delete(first);}}
streamRouter.get('/:sig/:name?',async(req,res)=>{let fileId:string;try{fileId=verifyFile(req.params.sig);}catch{return res.status(403).json({error:'LINK_EXPIRED'});}
 const file=await prisma.file.findUnique({where:{id:fileId},include:{account:true}});if(!file||!file.downloadUrl)return res.status(404).json({error:'NOT_FOUND'});
 const client=driverFor(file.account);
 if(req.query.thumb){const key=`${file.id}:${file.thumbnailUrl}:${file.uploadedAt.getTime()}`;let hit=cache.get(key);
  if(!hit&&file.thumbnailUrl&&(miss.get(key)||0)<Date.now()){try{const t=await client.thumbnail(file.thumbnailUrl);if(t){hit=t;put(key,t);}else miss.set(key,Date.now()+600000);}catch(e:any){miss.set(key,Date.now()+120000);}}
  if(hit){res.setHeader('Content-Type',hit.type);res.setHeader('Cache-Control','private, max-age=86400');return res.end(hit.data);}
  if(file.fileType!=='IMAGE'||Number(file.size)>25*1024*1024)return res.status(404).json({error:'NO_THUMBNAIL'});
 }
 try{const range=req.headers.range as string|undefined;const r=isVirtualStorage(file.downloadUrl)?await streamVirtualStorage(file.downloadUrl!,file.account.userId,file,range):await client.stream(file,range);
  const upstreamType=String(r.headers['content-type']||'').split(';')[0];const known=file.mimeType&&file.mimeType!=='folder'?file.mimeType:'';
  let type=(!upstreamType||/octet-stream|binary|force-download/.test(upstreamType))&&known?known:upstreamType||known||'application/octet-stream';
  if(/^text\/|json|xml|javascript/.test(type)&&!type.includes('charset'))type+='; charset=utf-8';
  res.status(r.status);res.setHeader('Content-Type',type);for(const h of ['content-length','content-range','accept-ranges','last-modified','etag'])if(r.headers[h])res.setHeader(h,String(r.headers[h]));
  if(!r.headers['accept-ranges'])res.setHeader('Accept-Ranges','bytes');
  const name=file.mimeType==='folder'?`${file.fileName}.zip`:file.fileName;res.setHeader('Content-Disposition',`${req.query.download?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`);res.setHeader('Cache-Control','private, max-age=3600');
  r.data.on('error',(e:any)=>{console.error('stream data',e?.message);res.destroy();});req.on('close',()=>r.data.destroy?.());r.data.pipe(res);
 }catch(e:any){console.error('stream',e?.response?.status||e?.message);if(!res.headersSent)res.status(e?.response?.status===404?404:e?.response?.status===400?400:/Bandwidth|509/.test(String(e?.message))?509:502).json({error:'CLOUD_UNAVAILABLE',message:/Bandwidth/.test(String(e?.message))?'MEGA alcanzó su límite de transferencia; inténtalo más tarde':undefined});}
});
