import {DrimeClient,Entry} from '../drimeClient.js';import {Driver,FileRef} from './common.js';
const QUICK_TYPES=['folder','image','video','audio','pdf','text',undefined] as const;
export class DrimeDriver implements Driver{provider='DRIME';c:DrimeClient;
 constructor(token:string,private email?:string,private password?:string|null){this.c=new DrimeClient(token);}
 async identity(){const m=await this.c.me();return{email:m.email,name:m.name};}
 quota(){return this.c.quota();}
 async listAll(on:(e:Entry,path:string)=>Promise<void>){return this.c.listAll(on);}
 async recent(){const got=new Map<string,Entry>();for(const type of QUICK_TYPES){try{const r=await this.c.listEntries(undefined,1,{type,perPage:type==='folder'?500:100});for(const e of r.items){if(e.parent_id!=null&&e.parent_id!==''&&Number(e.parent_id)===0)e.parent_id=null;got.set(String(e.id),e);}}catch(e:any){if(e?.response?.status===401||e?.response?.status===403)throw e;}}return [...got.values()];}
 findChild(name:string,parentId?:string|null){return this.c.findChild(name,parentId,true);}
 createFolder(name:string,parentId?:string|null){return this.c.createFolder(name,parentId);}
 async rename(id:string,name:string){await this.c.rename(id,name);}
 async remove(id:string,_f:boolean,forever=false){await this.c.deleteEntries([id],forever);}
 async stream(f:FileRef,range?:string){const hash=decodeURIComponent((f.downloadUrl||'').split('/').pop()||'');const r=await this.c.stream(hash,range);return{status:r.status,headers:r.headers as any,data:r.data};}
 thumbnail(ref:string){return this.c.thumbnail(ref);}
 uploadSimple(buf:Buffer,name:string,mime:string,parentId?:string|null){return this.c.uploadSimple(buf,name,mime,parentId);}
 begin(name:string,mime:string,size:number,parentId:string|null){return this.c.mpCreate(name,mime,size,parentId);}
 signParts(s:{key:string;uploadId:string},parts:number[]){return this.c.mpSignParts(s.key,s.uploadId,parts);}
 put(s:{key:string;uploadId:string},n:number,chunk:Buffer){return this.c.mpPut(s.key,s.uploadId,n,chunk);}
 finish(s:{key:string;uploadId:string},parts:{PartNumber:number;ETag:string}[],name:string,mime:string,size:number,parentId:string|null){return this.c.mpFinish(s.key,s.uploadId,parts,name,mime,size,parentId);}
 abort(s:{key:string;uploadId:string}){return this.c.mpAbort(s.key,s.uploadId);}
 async login(){if(this.password&&this.email)await DrimeClient.login(this.email,this.password);}
}
