import {Router} from 'express';import jwt from 'jsonwebtoken';import {z} from 'zod';import {env} from '../config.js';import {prisma,syncQueue} from '../lib.js';import {decryptToken,encryptToken} from '../crypto.js';import {accountManager} from '../services/accountManager.js';import {createPkcePair} from '../services/oauthPkce.js';import {googleAuthUrl,googleExchange} from '../services/providers/gdrive.js';import {pcloudLogin,pcloudOAuthUrl,pcloudOAuthExchange} from '../services/providers/pcloud.js';import {megaLogin} from '../services/providers/mega.js';import {driverFor} from '../services/providers/index.js';
import {AccountLimitReached,upsertConnectedAccount} from '../services/accountLimits.js';
/** Conexión de nubes: Google Drive (OAuth), pCloud y MEGA (correo + contraseña). */
export const cloudsRouter=Router();export const cloudsPublicRouter=Router();
const googleReady=()=>!!(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET);
const pcloudReady=()=>!!(env.PCLOUD_CLIENT_ID&&env.PCLOUD_CLIENT_SECRET);const pcloudRedirect=()=>`${env.API_PUBLIC_URL.replace(/\/$/,'')}/api/clouds/pcloud/callback`;
cloudsRouter.get('/providers',(_req,res)=>res.json({DRIME:true,GDRIVE:googleReady(),MEGA:true,PCLOUD:true,PCLOUD_OAUTH:pcloudReady()}));
/** Crea o actualiza (misma nube + mismo correo) la cuenta del usuario y lanza la primera sincronización. */
async function upsertAccount(userId:string,provider:string,email:string,name:string,cred:string,password?:string){
 const data:any={apiToken:cred,keepaliveError:null,lastLoginAt:new Date(),...(password!==undefined?{drimePassword:password?encryptToken(password):null}:{})};
 const result=await upsertConnectedAccount({userId,provider,email,createData:{name:name.slice(0,60),...data},updateData:data});const a=result.account;
 try{const q=await driverFor(a).quota();await accountManager.applyQuota(a.id,q.totalSpace,q.usedSpace);}catch(e:any){console.error('quota',provider,e?.message);}
 await syncQueue.add('account-sync',{accountId:a.id},{jobId:`connect-${a.id}-${Math.floor(Date.now()/60000)}`,attempts:5,backoff:{type:'exponential',delay:5000},removeOnComplete:{age:3600},removeOnFail:{age:86400}});return{id:a.id,updated:result.updated};}
cloudsRouter.post('/google/start',async(req,res)=>{if(!googleReady())return res.status(503).json({error:'GOOGLE_NOT_CONFIGURED',message:'Google Drive aún no está configurado en el servidor'});const name=z.string().trim().max(60).optional().parse(req.body?.name)||'';
 const pkce=createPkcePair();const state=jwt.sign({n:name,p:'gdrive',v:encryptToken(JSON.stringify({verifier:pkce.verifier}))},env.JWT_SECRET+':oauth-state',{subject:req.userId!,expiresIn:'15m'});res.json({url:googleAuthUrl(state,pkce.challenge)});});
cloudsPublicRouter.get('/google/callback',async(req,res)=>{const back=(q:string)=>res.redirect(`${env.FRONTEND_URL.replace(/\/$/,'')}/?cloud=${q}`);
 try{if(req.query.error)return back(`error&reason=${encodeURIComponent(String(req.query.error))}`);const st=jwt.verify(String(req.query.state||''),env.JWT_SECRET+':oauth-state') as {sub:string;n?:string;p:string;v?:string};if(st.p!=='gdrive')throw new Error('BAD_STATE');
  const verifier=st.v?JSON.parse(decryptToken(st.v)).verifier as string:undefined;const t=await googleExchange(String(req.query.code||''),verifier);if(!t.refresh_token)return back('error&reason=no_refresh_token');
  if(!await prisma.user.findUnique({where:{id:st.sub}}))return back('error&reason=user');
  const r=await upsertAccount(st.sub,'GDRIVE',t.email,st.n||`Drive ${t.email.split('@')[0]}`,encryptToken(JSON.stringify({refresh_token:t.refresh_token,email:t.email})));return back(`gdrive&ok=1${r.updated?'&updated=1':''}`);}
 catch(e:any){if(e instanceof AccountLimitReached)return back('error&reason=account_limit');console.error('google callback',e?.response?.data||e?.message);return back('error&reason=google');}});
const creds=z.object({name:z.string().trim().max(60).optional(),email:z.string().trim().email().max(200),password:z.string().min(1).max(500)});
cloudsRouter.post('/pcloud',async(req,res,next)=>{try{const x=creds.parse(req.body);let c;try{c=await pcloudLogin(x.email,x.password);}catch(e:any){return res.status(400).json({error:'CLOUD_LOGIN_FAILED',message:e?.message||'pCloud rechazó el acceso'});}
 const r=await upsertAccount(req.userId!,'PCLOUD',c.email,x.name||`pCloud ${c.email.split('@')[0]}`,encryptToken(JSON.stringify({auth:c.auth,host:c.host,email:c.email})),x.password);res.status(r.updated?200:202).json(r);}catch(e){if(e instanceof AccountLimitReached)return res.status(409).json({error:e.code,message:e.message,limit:e.limit,connected:e.connected});next(e);}});
cloudsRouter.post('/mega',async(req,res,next)=>{try{const x=creds.parse(req.body);let m;try{m=await megaLogin(x.email,x.password);}catch(e:any){return res.status(400).json({error:'CLOUD_LOGIN_FAILED',message:e?.code==='CREDENTIALS'?e.message:`MEGA: ${e?.message||'error'}`});}
 const r=await upsertAccount(req.userId!,'MEGA',m.email,x.name||`MEGA ${m.email.split('@')[0]}`,encryptToken(JSON.stringify({email:x.email,password:x.password})));res.status(r.updated?200:202).json(r);}catch(e){if(e instanceof AccountLimitReached)return res.status(409).json({error:e.code,message:e.message,limit:e.limit,connected:e.connected});next(e);}});

cloudsRouter.post('/pcloud/start',async(req,res)=>{if(!pcloudReady())return res.status(503).json({error:'PCLOUD_OAUTH_NOT_CONFIGURED',message:'El acceso con pCloud aún no está configurado en el servidor; usa correo y contraseña'});const name=z.string().trim().max(60).optional().parse(req.body?.name)||'';
 const state=jwt.sign({n:name,p:'pcloud'},env.JWT_SECRET+':oauth-state',{subject:req.userId!,expiresIn:'15m'});res.json({url:pcloudOAuthUrl(env.PCLOUD_CLIENT_ID!,pcloudRedirect(),state)});});
cloudsPublicRouter.get('/pcloud/callback',async(req,res)=>{const back=(q:string)=>res.redirect(`${env.FRONTEND_URL.replace(/\/$/,'')}/?cloud=${q}`);
 try{if(req.query.error||!req.query.code)return back(`error&reason=${encodeURIComponent(String(req.query.error||'access_denied'))}`);const st=jwt.verify(String(req.query.state||''),env.JWT_SECRET+':oauth-state') as {sub:string;n?:string;p:string};if(st.p!=='pcloud')throw new Error('BAD_STATE');
  if(!await prisma.user.findUnique({where:{id:st.sub}}))return back('error&reason=user');
  const c=await pcloudOAuthExchange(env.PCLOUD_CLIENT_ID!,env.PCLOUD_CLIENT_SECRET!,String(req.query.code),req.query.hostname?String(req.query.hostname):undefined);
  const r=await upsertAccount(st.sub,'PCLOUD',c.email,st.n||`pCloud ${c.email.split('@')[0]}`,encryptToken(JSON.stringify({auth:c.auth,host:c.host,email:c.email,oauth:true})),'');return back(`pcloud&ok=1${r.updated?'&updated=1':''}`);}
 catch(e:any){if(e instanceof AccountLimitReached)return back('error&reason=account_limit');console.error('pcloud callback',e?.response?.data||e?.message);return back('error&reason=pcloud');}});
