import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib.js';
import { isAllowedVibeXTarget } from '../services/vibexUrl.js';

export const vibexRouter = Router();
const provider = z.enum(['NOTION', 'GITHUB']);
const sessionBody = z.object({
  provider,
  slot: z.number().int().min(1).max(4),
  label: z.string().trim().min(1).max(100),
  targetUrl: z.string().trim().min(1).max(500).url(),
  projectId: z.string().uuid().nullable().optional(),
}).superRefine((value, ctx) => {
  if (!isAllowedVibeXTarget(value.provider, value.targetUrl)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetUrl'],
      message: 'El enlace debe ser HTTPS y pertenecer al servicio elegido.',
    });
  }
});
const idSchema = z.string().uuid();
async function validProject(userId: string, projectId?: string | null) {
  if (!projectId) return true;
  return !!await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
}

vibexRouter.get('/sessions', async (req, res) => {
  const sessions = await prisma.vibeXSession.findMany({
    where: { userId: req.userId! },
    include: { project: { select: { id: true, name: true } } },
    orderBy: [{ provider: 'asc' }, { slot: 'asc' }],
  });
  res.json(sessions);
});

vibexRouter.post('/sessions', async (req, res, next) => {
  try {
    const x = sessionBody.parse(req.body);
    if (!await validProject(req.userId!, x.projectId)) return res.status(400).json({ error: 'INVALID_PROJECT' });
    const session = await prisma.vibeXSession.create({ data: { ...x, userId: req.userId! } });
    res.status(201).json(session);
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'SLOT_OCCUPIED', message: 'Ese espacio ya está configurado.' });
    next(e);
  }
});

vibexRouter.put('/sessions/:id', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
    const x = sessionBody.parse(req.body);
    if (!await validProject(req.userId!, x.projectId)) return res.status(400).json({ error: 'INVALID_PROJECT' });
    const result = await prisma.vibeXSession.updateMany({ where: { id: req.params.id, userId: req.userId! }, data: x });
    if (!result.count) return res.status(404).json({ error: 'NOT_FOUND' });
    res.status(204).end();
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'SLOT_OCCUPIED', message: 'Ese espacio ya está configurado.' });
    next(e);
  }
});

vibexRouter.delete('/sessions/:id', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  await prisma.vibeXSession.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
  res.status(204).end();
});
