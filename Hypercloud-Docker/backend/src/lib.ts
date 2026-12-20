import { PrismaClient } from '@prisma/client'; import { Queue } from 'bullmq'; import type { RequestHandler } from 'express'; import { env } from './config.js';
export const prisma=new PrismaClient();
export const connection={url:env.REDIS_URL};
export const syncQueue=new Queue('sync',{connection}); export const uploadQueue=new Queue('upload',{connection});
export const notificationQueue=new Queue('notification',{connection}); export const statsQueue=new Queue('stats',{connection});
export const asyncHandler=(handler:RequestHandler):RequestHandler=>(req,res,next)=>{void Promise.resolve(handler(req,res,next)).catch(next);};
export const jsonBigInt=(value:unknown)=>JSON.parse(JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v));
