import axios from 'axios';import {Driver,FileRef,Entry,CapacityError,CredentialsError,walkFlat,toDrimeFile,mimeOf,extOf} from './common.js';
const HOSTS=['api.pcloud.com','eapi.pcloud.com'];const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const AUTH_ERR=new Set([1000,2000,2094,2095,2012]);
export type PCloudCred={auth:string;host:string;email:string;oauth?:boolean};
/** Inicia sesión con correo/contraseña y devuelve el token de sesión (prueba servidores de EE. UU. y de la UE). */
import crypto from 'node:crypto';
const sha1=(x:string)=>crypto.createHash('sha1').update(x,'utf8').digest('hex');
export async function pcloudLogin(email:string,password:string):Promise<PCloudCred&{quota:number;used:number}>{email=email.trim();let last:any;
 for(const host of HOSTS){for(const mode of ['plain','digest','lower']){const user=mode==='lower'?email.toLowerCase():email;const p:Record<string,string>={getauth:'1',username:user,device:'Hyper Cloud',authexpire:'31536000'};
  if(mode==='digest'){const g=(await axios.get(`https://${host}/getdigest`,{timeout:20000})).data;p.digest=g.digest;p.passworddigest=sha1(password+sha1(user.toLowerCase())+g.digest);}else p.password=password;
  const {data}=await axios.post(`https://${host}/userinfo`,new URLSearchParams(p),{timeout:20000});
  if(data.result===0)return{auth:data.auth,host,email:data.email||email,quota:Number(data.quota||0),used:Number(data.usedquota||0)};last={...data,host};
  if(data.result===2297||data.result===2064)throw new Error('pCloud pide verificación en dos pasos: desactívala para conectar esta cuenta');
  if(data.result!==2000)break;if(mode==='lower'&&user===email)break;}}
 const err:any=new Error(last?.result===2000?'pCloud rechazó el correo o la contraseña. Si creaste la cuenta con Google, Apple o Facebook, primero crea una contraseña en pCloud (Configuración → Cuenta → Cambiar/crear contraseña) o usa «¿Olvidaste tu contraseña?» en pcloud.com.':`pCloud (${last?.result}): ${last?.error||'no se pudo iniciar sesión'}`);err.code='PCLOUD_LOGIN_FAILED';throw err;}
export class PCloudDriver implements Driver{provider='PCLOUD';
 constructor(private cred:PCloudCred,private password:string|null,private onAuth:(c:PCloudCred)=>Promise<void>){}
 private async call(method:string,params:Record<string,any>={},opts:any={},tries=0):Promise<any>{let r;try{r=await axios({url:`https://${this.cred.host}/${method}`,method:opts.method||'get',params:{...params,...(this.cred.oauth?{access_token:this.cred.auth}:{auth:this.cred.auth})},data:opts.data,headers:opts.headers,timeout:opts.timeout??60000,maxBodyLength:Infinity,maxContentLength:Infinity});}
  catch(e:any){if(tries<4&&(!e.response||e.response.status>=500||e.response.status===429)){await sleep(800*2**tries);return this.call(method,params,opts,tries+1);}throw e;}
  const d=r.data;if(d?.result===0||d?.result===undefined)return d;
  if(AUTH_ERR.has(d.result)){if(this.password&&!this.cred.oauth&&tries<1){const c=await pcloudLogin(this.cred.email,this.password);this.cred={auth:c.auth,host:c.host,email:c.email};await this.onAuth(this.cred);return this.call(method,params,opts,tries+1);}throw new CredentialsError('pCloud rechazó la sesión; vuelve a conectar la cuenta');}
  if(d.result===2008)throw new CapacityError();if(d.result===4000&&tries<4){await sleep(3000*(tries+1));return this.call(method,params,opts,tries+1);}
  const err:any=new Error(`pCloud ${d.result}: ${d.error||'error'}`);err.pcloud=d.result;throw err;}
 private toEntry(m:any):Entry{const isFolder=!!m.isfolder;const p=Number(m.parentfolderid||0);return{id:isFolder?`d${m.folderid}`:`f${m.fileid}`,name:m.name,file_size:Number(m.size||0),mime:isFolder?undefined:mimeOf(m.name,m.contenttype),extension:isFolder?undefined:(extOf(m.name)||undefined),type:isFolder?'folder':undefined,parent_id:p===0?null:`d${p}`,created_at:new Date(m.created||Date.now()).toISOString(),updated_at:new Date(m.modified||m.created||Date.now()).toISOString(),thumbnail_url:m.thumb?`pthumb:${m.fileid}`:null};}
 private fid(id?:string|null){return id?Number(String(id).replace(/^d/,'')):0;}
 async identity(){const d=await this.call('userinfo');return{email:d.email,name:d.email};}
 async quota(){const d=await this.call('userinfo');const total=BigInt(d.quota||0),used=BigInt(d.usedquota||0);return{totalSpace:total,usedSpace:used,availableSpace:total>used?total-used:0n};}
 private async flat(){const d=await this.call('listfolder',{folderid:0,recursive:1,timeformat:'timestamp'},{timeout:120000});const out:Entry[]=[];const rec=(m:any)=>{for(const c of m.contents||[]){const e=this.toEntry({...c,created:c.created*1000||Date.now(),modified:c.modified*1000||Date.now()});out.push(e);if(c.isfolder)rec(c);}};rec(d.metadata);return out;}
 async listAll(on:(e:Entry,path:string)=>Promise<void>){return walkFlat(await this.flat(),on);}
 async recent(){return null;}
 async findChild(name:string,parentId?:string|null){const d=await this.call('listfolder',{folderid:this.fid(parentId),nofiles:1});const hit=(d.metadata?.contents||[]).find((c:any)=>c.isfolder&&c.name===name);return hit?this.toEntry(hit):undefined;}
 async createFolder(name:string,parentId?:string|null){const d=await this.call('createfolderifnotexists',{folderid:this.fid(parentId),name});return this.toEntry(d.metadata);}
 async rename(id:string,name:string,isFolder:boolean){if(isFolder)await this.call('renamefolder',{folderid:this.fid(id),toname:name});else await this.call('renamefile',{fileid:Number(id.slice(1)),toname:name});}
 async remove(id:string,isFolder:boolean){if(isFolder)await this.call('deletefolderrecursive',{folderid:this.fid(id)});else await this.call('deletefile',{fileid:Number(id.slice(1))});}
 async stream(f:FileRef,range?:string){if(!f.drimeFileId.startsWith('f'))throw Object.assign(new Error('FOLDER_DOWNLOAD_UNSUPPORTED'),{response:{status:400}});const d=await this.call('getfilelink',{fileid:Number(f.drimeFileId.slice(1)),forcedownload:0});
  const r=await axios.get(`https://${d.hosts[0]}${d.path}`,{responseType:'stream',timeout:0,headers:range?{Range:range}:{},validateStatus:(s:number)=>s<400});return{status:r.status,headers:r.headers as any,data:r.data};}
 async thumbnail(ref:string){if(!ref.startsWith('pthumb:'))return null;const d=await this.call('getthumblink',{fileid:Number(ref.slice(7)),size:'400x400'});const r=await axios.get(`https://${d.hosts[0]}${d.path}`,{responseType:'arraybuffer',timeout:20000});const type=String(r.headers['content-type']||'');return type.startsWith('image/')?{type,data:Buffer.from(r.data)}:null;}
 async uploadSimple(buf:Buffer,name:string,mime:string,parentId?:string|null){const form=new FormData();form.append('file',new Blob([Uint8Array.from(buf)],{type:mime}),name);const d=await this.call('uploadfile',{folderid:this.fid(parentId),filename:name,nopartial:1,renameifexists:1,timeformat:'timestamp'},{method:'post',data:form,timeout:0});const m=d.metadata?.[0];return toDrimeFile(this.toEntry({...m,created:m.created*1000,modified:m.modified*1000}));}
 async begin(){const d=await this.call('upload_create');return{uploadid:d.uploadid};}
 async put(s:any,n:number,chunk:Buffer){await this.call('upload_write',{uploadid:s.uploadid,uploadoffset:(n-1)*8*1024*1024},{method:'put',data:chunk,headers:{'Content-Type':'application/octet-stream'},timeout:300000});return String(n);}
 async finish(s:any,_p:any,name:string,_m:string,_size:number,parentId:string|null){const d=await this.call('upload_save',{uploadid:s.uploadid,folderid:this.fid(parentId),name,renameifexists:1,timeformat:'timestamp'});const m=d.metadata;return toDrimeFile(this.toEntry({...m,created:m.created*1000,modified:m.modified*1000}));}
 async abort(s:any){try{await this.call('upload_delete',{uploadid:s.uploadid});}catch{}}
 async login(){if(this.cred.oauth){await this.call('userinfo');return;}if(this.password){const c=await pcloudLogin(this.cred.email,this.password);this.cred={auth:c.auth,host:c.host,email:c.email};await this.onAuth(this.cred);}}
}

/** OAuth oficial de pCloud: funciona también con cuentas creadas con Google/Apple/Facebook y no guarda contraseñas. */
export const pcloudOAuthUrl=(clientId:string,redirect:string,state:string)=>`https://my.pcloud.com/oauth2/authorize?${new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:redirect,state})}`;
export async function pcloudOAuthExchange(clientId:string,secret:string,code:string,hostname?:string):Promise<PCloudCred&{quota:number;used:number}>{const hosts=hostname&&HOSTS.includes(hostname)?[hostname]:HOSTS;let last:any;
 for(const host of hosts){const {data}=await axios.get(`https://${host}/oauth2_token`,{params:{client_id:clientId,client_secret:secret,code},timeout:20000});if(data.result===0&&data.access_token){const u=(await axios.get(`https://${host}/userinfo`,{params:{access_token:data.access_token},timeout:20000})).data;if(u.result!==0)throw new Error(`pCloud ${u.result}: ${u.error}`);return{auth:data.access_token,host,email:u.email,oauth:true,quota:Number(u.quota||0),used:Number(u.usedquota||0)};}last=data;}
 throw new Error(`pCloud ${last?.result}: ${last?.error||'no se pudo autorizar'}`);}
