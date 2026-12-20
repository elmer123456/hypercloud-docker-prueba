import {createRequire} from 'node:module';import {Driver,FileRef,Entry,CapacityError,CredentialsError,SeqWriter,walkFlat,toDrimeFile,mimeOf,extOf,parseRange} from './common.js';
const mega:any=createRequire(import.meta.url)('megajs');
type Cred={email:string;password:string};
const sessions=new Map<string,{p:Promise<any>;at:number}>();
function mapErr(e:any):never{const m=String(e?.message||e);if(/EOVERQUOTA|\(-17\)|over quota/i.test(m))throw new CapacityError();throw e;}
function loginErr(e:any):never{const m=String(e?.message||e);if(/EMFAREQUIRED|\(-26\)/.test(m))throw new CredentialsError('MEGA pide verificación en dos pasos: desactívala para conectar esta cuenta');if(/ENOENT|EINCOMPLETE|\(-13\)|EBLOCKED|ESID|EKEY|\(-9\)|\(-16\)|\(-15\)/.test(m))throw new CredentialsError('MEGA rechazó el correo o la contraseña');throw e;}
/** Sesión de MEGA reutilizada por cuenta (iniciar sesión es costoso). */
async function storageFor(key:string,c:Cred,fresh=false){const s=sessions.get(key);if(s&&!fresh&&Date.now()-s.at<6*3600000){try{const st=await s.p;if(st.status!=='closed')return st;}catch{}}
 const p=new mega.Storage({email:c.email,password:c.password,keepalive:false,autoload:true,userAgent:'HyperCloud/1.0'}).ready;sessions.set(key,{p,at:Date.now()});try{return await p;}catch(e){sessions.delete(key);loginErr(e);}}
export async function megaLogin(email:string,password:string){const st=await storageFor(`login:${email}`,{email,password},true);const info=await st.getAccountInfo();sessions.delete(`login:${email}`);try{await st.close();}catch{}return{email:st.email||email,name:st.name||email,total:Number(info.spaceTotal||0),used:Number(info.spaceUsed||0)};}
export class MegaDriver implements Driver{provider='MEGA';
 constructor(private cred:Cred,private key:string){}
 private st(fresh=false){return storageFor(this.key,this.cred,fresh);}
 private async node(id:string){const st=await this.st();let n=st.files[id];if(!n){await st.reload(true);n=st.files[id];}if(!n)throw Object.assign(new Error('NOT_FOUND'),{response:{status:404}});return n;}
 private toEntry(n:any,root:any):Entry{const p=n.parent;const ts=new Date((n.timestamp||Date.now()/1000)*1000).toISOString();return{id:n.nodeId,name:n.name||'(sin nombre)',file_size:Number(n.size||0),mime:n.directory?undefined:mimeOf(n.name||''),extension:n.directory?undefined:(extOf(n.name||'')||undefined),type:n.directory?'folder':undefined,parent_id:!p||p===root||p.nodeId===root?.nodeId?null:p.nodeId,created_at:ts,updated_at:ts,thumbnail_url:null};}
 async identity(){const st=await this.st();return{email:st.email||this.cred.email,name:st.name||this.cred.email};}
 async quota(){const st=await this.st();try{const i=await st.getAccountInfo();const total=BigInt(Math.round(i.spaceTotal||0)),used=BigInt(Math.round(i.spaceUsed||0));return{totalSpace:total,usedSpace:used,availableSpace:total>used?total-used:0n};}catch(e){mapErr(e);}}
 async listAll(on:(e:Entry,path:string)=>Promise<void>){const st=await this.st();await st.reload(true);const root=st.root;const list:Entry[]=[];const rec=(n:any)=>{for(const c of n.children||[]){list.push(this.toEntry(c,root));if(c.directory)rec(c);}};rec(root);return walkFlat(list,on);}
 async recent(){return null;}
 async findChild(name:string,parentId?:string|null){const st=await this.st();const parent=parentId?await this.node(parentId):st.root;const hit=(parent.children||[]).find((c:any)=>c.directory&&c.name===name);return hit?this.toEntry(hit,st.root):undefined;}
 async createFolder(name:string,parentId?:string|null){const st=await this.st();const parent=parentId?await this.node(parentId):st.root;try{const f=await parent.mkdir(name);return this.toEntry(f,st.root);}catch(e){mapErr(e);}}
 async rename(id:string,name:string){const n=await this.node(id);await n.rename(name);}
 async remove(id:string,_f:boolean,forever=false){const n=await this.node(id);await n.delete(forever);}
 async stream(f:FileRef,range?:string){const n=await this.node(f.drimeFileId);if(n.directory)throw Object.assign(new Error('FOLDER_DOWNLOAD_UNSUPPORTED'),{response:{status:400}});const size=Number(n.size||0);const r=parseRange(range,size);
  const data=n.download(r?{start:r.start,end:r.end}:{});const headers:Record<string,any>={'content-type':mimeOf(n.name||'',f.mimeType),'accept-ranges':'bytes','content-length':String(r?r.end-r.start+1:size)};if(r)headers['content-range']=`bytes ${r.start}-${r.end}/${size}`;
  data.on('error',(e:any)=>console.error('mega stream',e?.message));return{status:r?206:200,headers,data};}
 async thumbnail(){return null;}
 async uploadSimple(buf:Buffer,name:string,mime:string,parentId?:string|null){const s=await this.begin(name,mime,buf.length,parentId||null);if(buf.length)await this.put(s,1,buf);return this.finish(s,[],name,mime,buf.length,parentId||null);}
 async begin(name:string,_m:string,size:number,parentId:string|null){const st=await this.st();const parent=parentId?await this.node(parentId):st.root;const up=parent.upload({name,size});const s:any={up,err:null,size,written:0};
  up.on('error',(e:any)=>{s.err=e;});s.done=up.complete.catch((e:any)=>{s.err=e;return null;});
  s.w=new SeqWriter(async(_n,b)=>{if(s.err)mapErr(s.err);if(!up.write(b))await new Promise<void>((ok,ko)=>{up.once('drain',ok);up.once('error',ko);});s.written+=b.length;});return s;}
 async put(s:any,n:number,chunk:Buffer){await s.w.put(n,chunk);return String(n);}
 async finish(s:any,..._rest:any[]){if(s.written<s.size)throw new Error('UPLOAD_INCOMPLETE');s.up.end();const f=await s.done;if(!f||s.err)mapErr(s.err||new Error('MEGA_UPLOAD_FAILED'));const st=await this.st();return toDrimeFile(this.toEntry(f,st.root));}
 async abort(s:any){s.w?.clear();try{s.up.destroy?.();}catch{}}
 async login(){await this.st(true);}
}
