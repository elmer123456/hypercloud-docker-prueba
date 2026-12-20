import jwt from 'jsonwebtoken';import type {Request} from 'express';import {env} from '../config.js';
const secret=()=>env.JWT_SECRET+':stream';
export function apiBase(req:Request){return process.env.RENDER_EXTERNAL_URL||`${req.protocol}://${req.get('host')}`;}
export function signFile(fileId:string,hours=6){const now=Math.floor(Date.now()/1000);const exp=Math.ceil(now/3600)*3600+hours*3600;return jwt.sign({f:fileId,exp},secret(),{noTimestamp:true});}
export function verifyFile(token:string){return (jwt.verify(token,secret()) as {f:string}).f;}
export function contentUrl(req:Request,file:{id:string;fileName:string}){return `${apiBase(req)}/api/stream/${signFile(file.id)}/${encodeURIComponent(file.fileName)}`;}
