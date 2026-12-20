import crypto from 'node:crypto'; import { env } from './config.js';
const key=crypto.createHash('sha256').update(env.TOKEN_ENCRYPTION_KEY).digest();
export function encryptToken(text:string){const iv=crypto.randomBytes(12);const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);const encrypted=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),encrypted].map(x=>x.toString('base64url')).join('.');}
export function decryptToken(value:string){const [i,t,e]=value.split('.').map(x=>Buffer.from(x,'base64url'));const d=crypto.createDecipheriv('aes-256-gcm',key,i);d.setAuthTag(t);return Buffer.concat([d.update(e),d.final()]).toString('utf8');}
