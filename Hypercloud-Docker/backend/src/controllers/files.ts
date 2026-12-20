import {Router,Request} from 'express';import multer from 'multer';import {z} from 'zod';import {Prisma} from '@prisma/client';import {prisma,jsonBigInt} from '../lib.js';import {orchestrateUpload} from '../services/uploadOrchestrator.js';import {contentUrl} from '../services/streamLinks.js';import {driverFor} from '../services/providers/index.js';import {accountManager} from '../services/accountManager.js';import {ensureFolder,cleanPath,joinPath} from '../services/folders.js';
import {deleteVirtualStorage,isVirtualStorage} from '../services/virtualStorage.js';
export const filesRouter=Router();const memory=multer({storage:multer.memoryStorage(),limits:{fileSize:200*1024*1024}});
const include={tags:{include:{tag:true}},account:{select:{id:true,name:true,provider:true}}} as const;
const withUrl=(req:Request,f:any)=>{const u=contentUrl(req,f);return{...f,...(isVirtualStorage(f.downloadUrl)?{downloadUrl:null}:{}),contentUrl:u,downloadLink:u+'?download=1',thumbUrl:f.thumbnailUrl||f.fileType==='IMAGE'?u+'?thumb=1':null,hasThumb:!!f.thumbnailUrl,isFolder:f.mimeType==='folder'};};
async function searchIds(userId:string,term:string){const like=`%${term}%`;const rows=await prisma.$queryRaw<{id:string}[]>`SELECT f.id FROM "File" f JOIN "DrimeAccount" a ON a.id=f."accountId" WHERE a."userId"=${userId}::uuid AND (f."fileName" ILIKE ${like} OR f."folderPath" ILIKE ${like} OR f."searchVector" @@ plainto_tsquery('spanish',${term}) OR similarity(f."fileName",${term})>0.25) LIMIT 500`;return rows.map(r=>r.id);}
filesRouter.get('/',async(req,res,next)=>{try{
 const q=z.object({cursor:z.string().uuid().optional(),accountId:z.string().uuid().optional(),type:z.enum(['IMAGE','VIDEO','AUDIO','DOCUMENT','OTHER']).optional(),tagId:z.string().uuid().optional(),q:z.string().trim().min(1).max(100).optional(),mode:z.enum(['explorer','flat']).default('flat'),path:z.string().default('/'),dateFrom:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),dateTo:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),sort:z.enum(['newest','oldest','name-asc','name-desc','largest','smallest']).default('newest'),minSizeMb:z.coerce.number().finite().min(0).max(1000000).optional(),maxSizeMb:z.coerce.number().finite().min(0).max(1000000).optional()}).parse(req.query);
 const where:Prisma.FileWhereInput={account:{userId:req.userId},accountId:q.accountId,fileType:q.type,tags:q.tagId?{some:{tagId:q.tagId}}:undefined};
 if(q.dateFrom||q.dateTo)where.uploadedAt={...(q.dateFrom?{gte:new Date(`${q.dateFrom}T00:00:00.000Z`)}:{}),...(q.dateTo?{lte:new Date(`${q.dateTo}T23:59:59.999Z`)}:{})};
 if(q.minSizeMb!==undefined||q.maxSizeMb!==undefined)where.size={...(q.minSizeMb!==undefined?{gte:BigInt(Math.floor(q.minSizeMb*1024*1024))}:{}),...(q.maxSizeMb!==undefined?{lte:BigInt(Math.floor(q.maxSizeMb*1024*1024))}:{})};
 if(q.q)where.id={in:await searchIds(req.userId!,q.q)};
 const orderBy:Prisma.FileOrderByWithRelationInput[]=q.sort==='oldest'?[{uploadedAt:'asc'},{id:'asc'}]:q.sort==='name-asc'?[{fileName:'asc'},{id:'asc'}]:q.sort==='name-desc'?[{fileName:'desc'},{id:'desc'}]:q.sort==='largest'?[{size:'desc'},{id:'desc'}]:q.sort==='smallest'?[{size:'asc'},{id:'asc'}]:[{uploadedAt:'desc'},{id:'desc'}];
 let folders:any[]=[];
 if(q.mode==='explorer'){where.folderPath=q.path;if(!q.cursor)folders=await prisma.file.findMany({where:{...where,mimeType:'folder'},orderBy:{fileName:'asc'},include,take:500});where.NOT={mimeType:'folder'};}
 else if(!q.q)where.NOT={mimeType:'folder'};
 const items=await prisma.file.findMany({where,take:41,...(q.cursor?{cursor:{id:q.cursor},skip:1}:{}),orderBy,include});
 const next=items.length>40?items.pop()?.id:null;
 const fmap=new Map<string,any>();for(const f of folders){const k=f.fileName.toLowerCase();const ex=fmap.get(k);if(ex){ex.accountNames.push(f.account?.name);ex.ids.push(f.id);}else fmap.set(k,{...f,accountNames:[f.account?.name],ids:[f.id]});}folders=[...fmap.values()];
 res.json(jsonBigInt({folders:folders.map(f=>withUrl(req,f)),items:items.map(f=>withUrl(req,f)),nextCursor:next}));
}catch(e){next(e);}});
filesRouter.get('/search',async(req,res,next)=>{try{const term=z.string().min(1).parse(req.query.q);const ids=await searchIds(req.userId!,term);const items=await prisma.file.findMany({where:{id:{in:ids}},include,take:50,orderBy:{uploadedAt:'desc'}});res.json(jsonBigInt(items.map(f=>withUrl(req,f))));}catch(e){next(e);}});
filesRouter.get('/:id',async(req,res)=>{const f=await prisma.file.findFirst({where:{id:req.params.id,account:{userId:req.userId}},include});if(!f)return res.status(404).json({error:'NOT_FOUND'});res.json(jsonBigInt(withUrl(req,f)));});
filesRouter.post('/upload',memory.array('files',20),async(req,res,next)=>{try{const files=(req.files as Express.Multer.File[])||[];if(!files.length)return res.status(400).json({error:'FILE_REQUIRED'});const out=[];for(const file of files){const name=Buffer.from(file.originalname,'latin1').toString('utf8');out.push(await orchestrateUpload(req.userId!,file.buffer,name,file.mimetype||'application/octet-stream'));}res.status(201).json(jsonBigInt(out.map(f=>withUrl(req,f))));}catch(e:any){if(e?.code==='NO_SPACE_AVAILABLE')return res.status(507).json({error:'NO_SPACE_AVAILABLE',message:'Ninguna cuenta tiene espacio suficiente'});next(e);}});

const clientOf=driverFor;
const esc=(p:string)=>p.replace(/[\\%_]/g,m=>'\\'+m);
// Crear carpeta en la ruta actual (en la cuenta que ya tenga esa ruta, o en la cuenta elegida por la rotación)
filesRouter.post('/folders',async(req,res,next)=>{try{const x=z.object({name:z.string().trim().min(1).max(255).refine(v=>!/[\\/]/.test(v)),path:z.string().max(2000).default('/'),accountId:z.string().uuid().optional()}).parse(req.body);const path=cleanPath(x.path);
 let accountId=x.accountId;if(accountId&&!await prisma.drimeAccount.findFirst({where:{id:accountId,userId:req.userId}}))return res.status(404).json({error:'NOT_FOUND'});
 if(!accountId&&path!=='/'){const parts=path.split('/').filter(Boolean);const owner=await prisma.file.findFirst({where:{account:{userId:req.userId},mimeType:'folder',folderPath:parts.length>1?'/'+parts.slice(0,-1).join('/'):'/',fileName:parts[parts.length-1]},select:{accountId:true}});accountId=owner?.accountId;}
 if(!accountId)accountId=(await accountManager.selectBestAccount(req.userId!,0n)).id;
 const a=await prisma.drimeAccount.findUniqueOrThrow({where:{id:accountId}});await ensureFolder(a.id,clientOf(a),joinPath(path,x.name));
 const f=await prisma.file.findFirst({where:{accountId:a.id,mimeType:'folder',folderPath:path,fileName:x.name},include});res.status(201).json(jsonBigInt(f?withUrl(req,f):{}));}catch(e:any){if(e?.code==='NO_SPACE_AVAILABLE')return res.status(507).json({error:'NO_SPACE_AVAILABLE'});next(e);}});
// Para carpetas: se aplica a la misma ruta en todas las cuentas (el explorador las muestra fusionadas)
async function targets(userId:string,id:string){const f=await prisma.file.findFirst({where:{id,account:{userId}},include:{account:true}});if(!f)return [];if(f.mimeType!=='folder')return [f];return prisma.file.findMany({where:{account:{userId},mimeType:'folder',folderPath:f.folderPath,fileName:f.fileName},include:{account:true}});}
filesRouter.patch('/:id',async(req,res,next)=>{try{const x=z.object({name:z.string().trim().min(1).max(255).refine(v=>!/[\\/]/.test(v))}).parse(req.body);const list=await targets(req.userId!,req.params.id);if(!list.length)return res.status(404).json({error:'NOT_FOUND'});
 for(const f of list){if(!isVirtualStorage(f.downloadUrl))await clientOf(f.account).rename(f.drimeFileId,x.name,f.mimeType==='folder');await prisma.file.update({where:{id:f.id},data:{fileName:x.name,extension:f.mimeType==='folder'?null:(x.name.includes('.')?x.name.split('.').pop()!.toLowerCase():null)}});
  if(f.mimeType==='folder'){const oldP=joinPath(f.folderPath,f.fileName),newP=joinPath(f.folderPath,x.name);await prisma.$executeRaw`UPDATE "File" SET "folderPath"=(${newP}::text||substr("folderPath",${oldP.length+1}::int)) WHERE "accountId"=${f.accountId}::uuid AND ("folderPath"=${oldP} OR "folderPath" LIKE ${esc(oldP)+'/%'})`;}}
 res.status(204).end();}catch(e){next(e);}});
filesRouter.delete('/:id',async(req,res,next)=>{try{const list=await targets(req.userId!,req.params.id);if(!list.length)return res.status(404).json({error:'NOT_FOUND'});
 for(const f of list){if(isVirtualStorage(f.downloadUrl))await deleteVirtualStorage(f.downloadUrl!,req.userId!);else await clientOf(f.account).remove(f.drimeFileId,f.mimeType==='folder',false);await prisma.file.delete({where:{id:f.id}}).catch(()=>{});
  if(f.mimeType==='folder'){const p=joinPath(f.folderPath,f.fileName);await prisma.file.deleteMany({where:{accountId:f.accountId,OR:[{folderPath:p},{folderPath:{startsWith:p+'/'}}]}});}}
 res.status(204).end();}catch(e){next(e);}});
