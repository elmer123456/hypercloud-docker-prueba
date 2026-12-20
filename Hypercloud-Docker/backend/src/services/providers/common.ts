import type {Readable} from 'node:stream';import type {DrimeQuota,DrimeFile,Entry} from '../drimeClient.js';
export type {DrimeQuota,DrimeFile,Entry};
export type StreamResult={status:number;headers:Record<string,any>;data:Readable};
export type FileRef={drimeFileId:string;downloadUrl:string|null;mimeType:string|null;fileName:string;size:bigint};
export type UploadState=any;
export interface Driver{
 provider:string;
 identity():Promise<{email:string;name:string}>;
 quota():Promise<DrimeQuota>;
 /** Recorre todo el árbol; onEntry recibe cada entrada (padres antes que hijos) con la ruta de su carpeta. */
 listAll(onEntry:(e:Entry,path:string)=>Promise<void>):Promise<Set<string>>;
 /** Entradas modificadas recientemente (para la sincronización rápida). null = no soportado. */
 recent():Promise<Entry[]|null>;
 findChild(name:string,parentId?:string|null):Promise<Entry|undefined>;
 createFolder(name:string,parentId?:string|null):Promise<Entry>;
 rename(id:string,name:string,isFolder:boolean):Promise<void>;
 remove(id:string,isFolder:boolean,forever?:boolean):Promise<void>;
 stream(f:FileRef,range?:string):Promise<StreamResult>;
 thumbnail(ref:string):Promise<{type:string;data:Buffer}|null>;
 uploadSimple(buf:Buffer,name:string,mime:string,parentId?:string|null):Promise<DrimeFile>;
 begin(name:string,mime:string,size:number,parentId:string|null,uploadId?:string):Promise<UploadState>;
 put(state:UploadState,n:number,chunk:Buffer):Promise<string>;
 finish(state:UploadState,parts:{PartNumber:number;ETag:string}[],name:string,mime:string,size:number,parentId:string|null):Promise<DrimeFile>;
 /** Crea URLs temporales para que el navegador envíe partes al proveedor. */
 signParts?(state:UploadState,partNumbers:number[]):Promise<{partNumber:number;url:string}[]>;
 verifyUploadedFile?(uploadId:string,parentId:string|null,size:number,name:string,resultId?:string):Promise<DrimeFile>;
 directStatus?(state:UploadState):Promise<{offset:number;done:boolean}>;
 abort(state:UploadState):Promise<void>;
 /** Inicio de sesión real (mantiene la cuenta activa). */
 login?():Promise<void>;
}
export class CapacityError extends Error{code='CAPACITY';constructor(m='Sin espacio en la cuenta'){super(m);}}
export class CredentialsError extends Error{code='CREDENTIALS';status=401;response={status:401};constructor(m='Credenciales rechazadas'){super(m);}}
export const PART=8*1024*1024;
const MIME:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',svg:'image/svg+xml',apng:'image/apng',jfif:'image/jpeg',tif:'image/tiff',tiff:'image/tiff',jxl:'image/jxl',heic:'image/heic',heif:'image/heif',avif:'image/avif',cr2:'image/x-canon-cr2',cr3:'image/x-canon-cr3',nef:'image/x-nikon-nef',arw:'image/x-sony-arw',dng:'image/x-adobe-dng',mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',qt:'video/quicktime',webm:'video/webm',mkv:'video/x-matroska',avi:'video/x-msvideo',wmv:'video/x-ms-wmv',flv:'video/x-flv',f4v:'video/mp4',mpg:'video/mpeg',mpeg:'video/mpeg',mts:'video/mp2t',m2ts:'video/mp2t',ts:'video/mp2t',mxf:'application/mxf',vob:'video/dvd',asf:'video/x-ms-asf',rm:'application/vnd.rn-realmedia',rmvb:'application/vnd.rn-realmedia-vbr',mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/opus',flac:'audio/flac',pdf:'application/pdf',txt:'text/plain',md:'text/markdown',csv:'text/csv',json:'application/json',html:'text/html',htm:'text/html',xml:'application/xml',zip:'application/zip',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',epub:'application/epub+zip',apk:'application/vnd.android.package-archive'};
export const extOf=(name:string)=>name.includes('.')?name.split('.').pop()!.toLowerCase():'';
export const mimeOf=(name:string,fallback?:string|null)=>fallback&&fallback!=='application/octet-stream'?fallback:(MIME[extOf(name)]||fallback||'application/octet-stream');
export const joinP=(path:string,name:string)=>(path==='/'?'':path)+'/'+name;
/** A partir de una lista plana (parent_id null = raíz) emite las entradas en orden BFS con su ruta. Ignora huérfanos. */
export async function walkFlat(list:Entry[],onEntry:(e:Entry,path:string)=>Promise<void>){const kids=new Map<string,Entry[]>();for(const e of list){const k=e.parent_id==null?'':String(e.parent_id);let a=kids.get(k);if(!a)kids.set(k,a=[]);a.push(e);}
 const seen=new Set<string>();const q:{id:string;path:string}[]=[{id:'',path:'/'}];while(q.length){const f=q.shift()!;for(const e of kids.get(f.id)||[]){const id=String(e.id);if(seen.has(id))continue;seen.add(id);await onEntry(e,f.path);if(e.type==='folder')q.push({id,path:joinP(f.path,e.name)});}}return seen;}
/** Escritor secuencial: las partes pueden llegar en paralelo/desordenadas; se escriben en orden 1,2,3… */
export class SeqWriter{next=1;private pending=new Map<number,{buf:Buffer;ok:()=>void;ko:(e:any)=>void;t:NodeJS.Timeout}>();private busy=false;
 constructor(private write:(n:number,buf:Buffer)=>Promise<void>){}
 put(n:number,buf:Buffer):Promise<void>{if(n<this.next)return Promise.resolve();return new Promise((ok,ko)=>{const old=this.pending.get(n);if(old){clearTimeout(old.t);old.ko(new Error('PART_RESENT'));}
  const t=setTimeout(()=>{if(this.pending.get(n)?.t===t){this.pending.delete(n);ko(new Error('PART_ORDER_TIMEOUT'));}},10*60000);this.pending.set(n,{buf,ok,ko,t});this.drain();});}
 private async drain(){if(this.busy)return;this.busy=true;try{while(this.pending.has(this.next)){const n=this.next,p=this.pending.get(n)!;this.pending.delete(n);clearTimeout(p.t);try{await this.write(n,p.buf);this.next++;p.ok();}catch(e){p.ko(e);break;}}}finally{this.busy=false;}}
 clear(){for(const p of this.pending.values()){clearTimeout(p.t);p.ko(new Error('ABORTED'));}this.pending.clear();}}
export function parseRange(range:string|undefined,size:number){if(!range)return null;const m=/^bytes=(\d*)-(\d*)$/.exec(range.trim());if(!m)return null;let s:number,e:number;if(m[1]===''){const n=Number(m[2]);if(!n)return null;s=Math.max(0,size-n);e=size-1;}else{s=Number(m[1]);e=m[2]===''?size-1:Math.min(Number(m[2]),size-1);}if(s>e||s>=size)return null;return{start:s,end:e};}
export const toDrimeFile=(e:Entry):DrimeFile=>({id:String(e.id),name:e.name,size:Number(e.file_size||0),mimeType:e.mime,extension:e.extension,thumbnailUrl:typeof e.thumbnail_url==='string'?e.thumbnail_url:undefined,hash:e.hash,createdAt:e.updated_at||e.created_at,downloadUrl:`/file-entries/download/${encodeURIComponent(e.hash||Buffer.from(`${e.id}|`).toString('base64url'))}`});
