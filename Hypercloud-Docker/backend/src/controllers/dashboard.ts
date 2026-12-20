import {Router} from 'express';import {prisma,jsonBigInt} from '../lib.js';export const dashboardRouter=Router();
dashboardRouter.get('/stats',async(req,res)=>res.json(jsonBigInt(await prisma.usageStat.findMany({where:{account:{userId:req.userId}},orderBy:{date:'asc'},take:90}))));
dashboardRouter.get('/overview',async(req,res)=>{const userId=req.userId!;const accounts=await prisma.drimeAccount.findMany({where:{userId},select:{id:true,name:true,provider:true,usedSpace:true,totalSpace:true,availableSpace:true,isBlocked:true}});
 const byType=await prisma.file.groupBy({by:['fileType'],where:{account:{userId},NOT:{mimeType:'folder'}},_count:{id:true},_sum:{size:true}});
 const folders=await prisma.file.count({where:{account:{userId},mimeType:'folder'}});
 const since=new Date(Date.now()-29*86400000);since.setUTCHours(0,0,0,0);
 const daily=await prisma.$queryRaw<{day:Date;files:bigint;bytes:bigint}[]>`SELECT date_trunc('day',f."uploadedAt") AS day,count(*) AS files,coalesce(sum(f.size),0) AS bytes FROM "File" f JOIN "DrimeAccount" a ON a.id=f."accountId" WHERE a."userId"=${userId}::uuid AND f."mimeType" IS DISTINCT FROM 'folder' AND f."uploadedAt">=${since} GROUP BY 1 ORDER BY 1`;
 const map=new Map(daily.map(d=>[new Date(d.day).toISOString().slice(0,10),d]));const series=[];for(let i=0;i<30;i++){const d=new Date(since.getTime()+i*86400000).toISOString().slice(0,10);const r=map.get(d);series.push({date:d,files:Number(r?.files||0),bytes:Number(r?.bytes||0)});}
 res.json(jsonBigInt({accounts,byType:byType.map(t=>({type:t.fileType,count:t._count.id,size:t._sum.size||0n})),folders,daily:series}));});
dashboardRouter.get('/notifications',async(req,res)=>{const items=await prisma.notification.findMany({where:{account:{userId:req.userId}},orderBy:{createdAt:'desc'},take:50,include:{account:{select:{name:true}}}});res.json({items,unread:items.filter(n=>!n.isRead).length});});
dashboardRouter.post('/notifications/read',async(req,res)=>{await prisma.notification.updateMany({where:{account:{userId:req.userId},isRead:false},data:{isRead:true}});res.status(204).end();});
