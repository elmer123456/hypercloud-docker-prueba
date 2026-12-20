import {prisma} from '../../lib.js';import {decryptToken,encryptToken} from '../../crypto.js';import {Driver} from './common.js';import {DrimeDriver} from './drime.js';import {GDriveDriver} from './gdrive.js';import {PCloudDriver} from './pcloud.js';import {MegaDriver} from './mega.js';
export * from './common.js';
export const PROVIDERS={DRIME:'Drime',GDRIVE:'Google Drive',MEGA:'MEGA',PCLOUD:'pCloud'} as const;
type Acc={id:string;provider?:string|null;apiToken:string;email:string;drimePassword?:string|null};
const pw=(a:Acc)=>a.drimePassword?decryptToken(a.drimePassword):null;
/** Devuelve el adaptador de la nube correspondiente a la cuenta. */
export function driverFor(a:Acc):Driver{const p=a.provider||'DRIME';
 if(p==='DRIME')return new DrimeDriver(decryptToken(a.apiToken),a.email,pw(a));
 const cred=JSON.parse(decryptToken(a.apiToken));
 if(p==='GDRIVE')return new GDriveDriver(cred,a.id);
 if(p==='PCLOUD')return new PCloudDriver(cred,pw(a),async c=>{await prisma.drimeAccount.update({where:{id:a.id},data:{apiToken:encryptToken(JSON.stringify(c))}});});
 if(p==='MEGA')return new MegaDriver(cred,a.id);
 throw new Error(`UNKNOWN_PROVIDER ${p}`);}
export async function driverById(accountId:string){const a=await prisma.drimeAccount.findUniqueOrThrow({where:{id:accountId}});return{a,driver:driverFor(a)};}
