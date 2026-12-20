import {prisma} from '../lib.js';import {isAccountWithinPlan} from '../services/accountLimits.js';import {Entry,entryHash,thumbOf} from '../services/drimeClient.js';import {driverFor,Driver} from '../services/providers/index.js';import {accountManager} from '../services/accountManager.js';import {isHeartbeat} from '../services/keepalive.js';import {isInternalStorageObject,isVirtualStorage} from '../services/virtualStorage.js';
type FT='IMAGE'|'VIDEO'|'AUDIO'|'DOCUMENT'|'OTHER';
const IMG=/^(jpe?g|jfif|pjpeg|png|apng|gif|webp|bmp|dib|svg|avif|heic|heif|heics|heifs|tif?f|jxl|ico|cur|psd|raw|dng|cr2|cr3|nef|nrw|arw|sr2|srf|raf|rw2|orf|pef|x3f|3fr|fff|iiq|mos|mrw|rwl|kdc|dcr|erf|mef|pxn|bay)$/i,VID=/^(mp4|m4v|mov|qt|mkv|webm|ogv|ogg|avi|wmv|flv|f4v|3gp|3g2|mpg|mpeg|m2v|mpv|m2ts|mts|ts|mxf|vob|asf|rm|rmvb|divx|xvid|dv|amv|mpe)$/i,AUD=/^(mp3|wav|ogg|oga|m4a|flac|aac|opus|wma|aiff?|amr|mid|midi)$/i,DOC=/^(pdf|docx?|xlsx?|pptx?|txt|md|csv|tsv|odt|ods|odp|rtf|json|html?|xml|epub|pages|numbers|key)$/i;
export function detectType(e:{type?:string;name:string;extension?:string|null;mime?:string|null}):FT{if(e.type==='folder')return 'OTHER';const ext=(e.extension||(e.name.includes('.')?e.name.split('.').pop():'')||'').toLowerCase(),mime=(e.mime||'').toLowerCase();
 if(IMG.test(ext))return 'IMAGE';if(VID.test(ext))return 'VIDEO';if(AUD.test(ext))return 'AUDIO';if(DOC.test(ext))return 'DOCUMENT';
 if(e.type==='image'||mime.startsWith('image/'))return 'IMAGE';if(e.type==='video'||mime.startsWith('video/'))return 'VIDEO';if(e.type==='audio'||mime.startsWith('audio/'))return 'AUDIO';
 if(e.type==='pdf'||e.type==='text'||e.type==='spreadsheet'||e.type==='word'||e.type==='powerPoint'||mime.includes('pdf')||mime.startsWith('text/')||mime.includes('officedocument')||mime.includes('opendocument'))return 'DOCUMENT';return 'OTHER';}
const join=(path:string,name:string)=>(path==='/'?'':path)+'/'+name;
function toData(e:Entry,path:string){const isFolder=e.type==='folder';const h=entryHash(e);return{fileName:e.name,extension:isFolder?null:(e.extension||(e.name.includes('.')?e.name.split('.').pop()!.toLowerCase():null)),mimeType:isFolder?'folder':(e.mime||null),fileType:detectType(e) as any,size:BigInt(Math.max(0,Math.round(Number(e.file_size||0)))),folderPath:path,thumbnailUrl:thumbOf(e),downloadUrl:`/file-entries/download/${encodeURIComponent(h)}`,uploadedAt:new Date(e.updated_at||e.created_at||Date.now())};}
type Row={id:string;drimeFileId:string;fileName:string;folderPath:string;size:bigint;mimeType:string|null;thumbnailUrl:string|null;uploadedAt:Date;fileType:string;downloadUrl:string|null};
const sel={id:true,drimeFileId:true,fileName:true,folderPath:true,size:true,mimeType:true,thumbnailUrl:true,uploadedAt:true,fileType:true,downloadUrl:true} as const;
const changed=(r:Row,d:ReturnType<typeof toData>)=>r.fileName!==d.fileName||r.folderPath!==d.folderPath||r.size!==d.size||r.mimeType!==d.mimeType||r.thumbnailUrl!==d.thumbnailUrl||r.fileType!==d.fileType||r.downloadUrl!==d.downloadUrl||Math.abs(r.uploadedAt.getTime()-d.uploadedAt.getTime())>999;
async function save(accountId:string,e:Entry,path:string,existing?:Row){const d=toData(e,path);if(existing&&!changed(existing,d))return false;await prisma.file.upsert({where:{accountId_drimeFileId:{accountId,drimeFileId:String(e.id)}},create:{accountId,drimeFileId:String(e.id),...d},update:d});return true;}
async function refreshQuota(a:{id:string;name:string},client:Driver){const quota=await client.quota();await accountManager.applyQuota(a.id,quota.totalSpace,quota.usedSpace);await quotaAlerts(a.id,a.name,quota.totalSpace,quota.usedSpace);}
const running=new Set<string>();
/** Sincronización completa: recorre todo el árbol, guarda solo lo que cambió y elimina lo que ya no existe en Drime. */
const lastFull=new Map<string,number>();const MIN_FULL:Record<string,number>={GDRIVE:300000,MEGA:60000,PCLOUD:30000,DRIME:0};
export async function syncAccount(accountId:string,auto=false){if(running.has(accountId))return -1;running.add(accountId);try{
 const a=await prisma.drimeAccount.findUniqueOrThrow({where:{id:accountId}});if(!a.isActive)return 0;if(!await isAccountWithinPlan(a.userId,a.id)){console.warn(JSON.stringify({event:'sync_skipped_plan_limit',accountId:a.id,provider:a.provider}));return -3;}if(auto&&Date.now()-(lastFull.get(accountId)||0)<(MIN_FULL[a.provider]??0))return -2;lastFull.set(accountId,Date.now());const client=driverFor(a);const started=new Date();await refreshQuota(a,client);
 const rows=await prisma.file.findMany({where:{accountId},select:sel});const map=new Map(rows.map(r=>[r.drimeFileId,r as Row]));let writes=0;
 const seen=await client.listAll(async(e,path)=>{if(isHeartbeat(e.name)||isInternalStorageObject(e.name))return;if(await save(a.id,e,path,map.get(String(e.id))))writes++;});
 const gone=rows.filter(r=>!isVirtualStorage(r.downloadUrl)&&!seen.has(r.drimeFileId)&&r.uploadedAt<started).map(r=>r.id);
 for(let i=0;i<gone.length;i+=500)await prisma.file.deleteMany({where:{id:{in:gone.slice(i,i+500)}}});
 await prisma.drimeAccount.update({where:{id:a.id},data:{lastSyncedAt:new Date()}});
 if(writes||gone.length)console.log(`full-sync ${a.name}: ${seen.size} entradas, ${writes} cambios, ${gone.length} eliminadas`);return seen.size;
}finally{running.delete(accountId);}}
/** Sincronización rápida (cada pocos segundos): trae lo más reciente de cada tipo y lo ubica en su carpeta ya conocida. */
export async function quickSync(accountId:string){
 const a=await prisma.drimeAccount.findUniqueOrThrow({where:{id:accountId}});if(!a.isActive)return 0;if(!await isAccountWithinPlan(a.userId,a.id)){console.warn(JSON.stringify({event:'sync_skipped_plan_limit',accountId:a.id,provider:a.provider}));return 0;}const client=driverFor(a);const list=await client.recent();if(list===null)return 0;await refreshQuota(a,client);
 const got=new Map<string,Entry>();for(const e of list)got.set(String(e.id),e);
 if(!got.size)return 0;
 const folders=await prisma.file.findMany({where:{accountId,mimeType:'folder'},select:{drimeFileId:true,fileName:true,folderPath:true}});
 const paths=new Map<string,string>(folders.map(f=>[f.drimeFileId,join(f.folderPath,f.fileName)]));
 // Carpetas nuevas o renombradas que vinieron en esta tanda: resolver su ruta por parent_id.
 const fEntries=[...got.values()].filter(e=>e.type==='folder');const byId=new Map(fEntries.map(e=>[String(e.id),e]));
 const resolve=(id:string,depth=0):string|undefined=>{const e=byId.get(id);if(!e)return paths.get(id);if(depth>64)return undefined;const p=e.parent_id==null||e.parent_id===''||Number(e.parent_id)===0?'/':resolve(String(e.parent_id),depth+1);return p===undefined?undefined:join(p,e.name);};
 const parentPath=(e:Entry)=>e.parent_id==null||e.parent_id===''||Number(e.parent_id)===0?'/':resolve(String(e.parent_id));
 for(const e of fEntries){const p=resolve(String(e.id));if(p)paths.set(String(e.id),p);}
 const ids=[...got.keys()];const rows=await prisma.file.findMany({where:{accountId,drimeFileId:{in:ids}},select:sel});const map=new Map(rows.map(r=>[r.drimeFileId,r as Row]));
 let writes=0;const renamedFolders:{oldPath:string;newPath:string}[]=[];
 for(const e of got.values()){if(isHeartbeat(e.name)||isInternalStorageObject(e.name))continue;const p=parentPath(e);if(p===undefined)continue;const old=map.get(String(e.id));
  if(e.type==='folder'&&old&&old.mimeType==='folder'){const before=join(old.folderPath,old.fileName),after=join(p,e.name);if(before!==after)renamedFolders.push({oldPath:before,newPath:after});}
  if(await save(a.id,e,p,old))writes++;}
 // Al renombrar/mover una carpeta, actualizar la ruta de todo su contenido sin esperar a la sincronización completa.
 for(const r of renamedFolders){await prisma.$executeRaw`UPDATE "File" SET "folderPath"=(${r.newPath}::text||substr("folderPath",${r.oldPath.length+1}::int)) WHERE "accountId"=${accountId}::uuid AND ("folderPath"=${r.oldPath} OR "folderPath" LIKE ${r.oldPath.replace(/[\\%_]/g,m=>'\\'+m)+'/%'})`;}
 if(writes)await prisma.drimeAccount.update({where:{id:a.id},data:{lastSyncedAt:new Date()}});return writes;}
async function notifyOnce(accountId:string,type:'SPACE_WARNING'|'ACCOUNT_BLOCKED'|'SYNC_ERROR',title:string,message:string,hours:number){const since=new Date(Date.now()-hours*3600000);const exists=await prisma.notification.findFirst({where:{accountId,type,createdAt:{gte:since}}});if(!exists)await prisma.notification.create({data:{accountId,type,title,message}});}
async function quotaAlerts(accountId:string,name:string,total:bigint,used:bigint){if(total===0n)return;const u=await prisma.drimeAccount.findUnique({where:{id:accountId},select:{allowUploads:true,user:{select:{notifySpace:true}}}});if(!u||!u.user.notifySpace||!u.allowUploads)return;const p=Number(used*100n/total);if(p>=90)await notifyOnce(accountId,'ACCOUNT_BLOCKED','Cuenta bloqueada',`${name} alcanzó ${p}% y ya no recibirá subidas`,24);else if(p>=75)await notifyOnce(accountId,'SPACE_WARNING','Espacio limitado',`${name} está al ${p}% de su capacidad`,24);}
export async function reportSyncError(accountId:string,error:any){try{const a=await prisma.drimeAccount.findUnique({where:{id:accountId}});if(!a)return;const status=error?.response?.status;if(status===429)return;await notifyOnce(accountId,'SYNC_ERROR','Error de sincronización',status===401||status===403?`Las credenciales de ${a.name} ya no son válidas. Vuelve a conectarla.`:`No se pudo sincronizar ${a.name} (${status||error?.message||'error'})`,1);}catch{}}
