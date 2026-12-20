import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib.js';

export const projectsRouter = Router();
const status = z.enum(['IDEA', 'ACTIVE', 'PAUSED', 'LIVE', 'ARCHIVED']);
const webUrl = z.string().trim().max(500).url().refine(v => ['https:', 'http:'].includes(new URL(v).protocol), 'URL inválida').nullable().optional();
const projectBody = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(5000).default(''),
  status: status.default('IDEA'),
  repositoryUrl: webUrl,
  deployUrl: webUrl,
  currentFocus: z.string().trim().default(''),
  nextAction: z.string().trim().default(''),
});
const updateBody = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(['IDEA', 'IMPROVEMENT', 'BUG', 'DEPLOYMENT', 'NOTE']).default('NOTE'),
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().max(10000).default(''),
});
const idSchema = z.string().uuid();

projectsRouter.get('/', async (req, res) => {
  const rows = await prisma.project.findMany({
    where: { userId: req.userId! },
    include: { _count: { select: { updates: true } }, updates: { take: 1, orderBy: { createdAt: 'desc' }, select: { id: true, type: true, title: true, createdAt: true } } },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  });
  res.json(rows);
});

projectsRouter.post('/', async (req, res, next) => {
  try {
    const x = projectBody.parse(req.body);
    if (x.id) {
      const existing = await prisma.project.findUnique({ where: { id: x.id } });
      if (existing) return existing.userId === req.userId ? res.json(existing) : res.status(409).json({ error: 'PROJECT_ID_CONFLICT' });
    }
    res.status(201).json(await prisma.project.create({ data: { ...x, userId: req.userId! } }));
  }
  catch (e) { next(e); }
});

projectsRouter.get('/:id', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  const project = await prisma.project.findFirst({ where: { id: req.params.id, userId: req.userId! }, include: { updates: { orderBy: { createdAt: 'desc' }, take: 100 } } });
  if (!project) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(project);
});

projectsRouter.put('/:id', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
    const x = projectBody.parse(req.body);
    const { id: _clientId, ...data } = x;
    const result = await prisma.project.updateMany({ where: { id: req.params.id, userId: req.userId! }, data });
    if (!result.count) return res.status(404).json({ error: 'NOT_FOUND' });
    res.status(204).end();
  } catch (e) { next(e); }
});

projectsRouter.delete('/:id', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  await prisma.project.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
  res.status(204).end();
});

projectsRouter.post('/:id/updates', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
    const x = updateBody.parse(req.body);
    const project = await prisma.project.findFirst({ where: { id: req.params.id, userId: req.userId! }, select: { id: true } });
    if (!project) return res.status(404).json({ error: 'NOT_FOUND' });
    if (x.id) {
      const existing = await prisma.projectUpdate.findUnique({ where: { id: x.id } });
      if (existing) return existing.projectId === project.id ? res.json(existing) : res.status(409).json({ error: 'UPDATE_ID_CONFLICT' });
    }
    const update = await prisma.projectUpdate.create({ data: { ...x, projectId: project.id } });
    await prisma.project.update({ where: { id: project.id }, data: { updatedAt: new Date() } });
    res.status(201).json(update);
  } catch (e) { next(e); }
});

projectsRouter.delete('/:id/updates/:updateId', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success || !idSchema.safeParse(req.params.updateId).success) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }
    const project = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.userId! },
      select: { id: true },
    });
    if (!project) return res.status(404).json({ error: 'NOT_FOUND' });
    const removed = await prisma.projectUpdate.deleteMany({
      where: { id: req.params.updateId, projectId: project.id },
    });
    if (removed.count) {
      await prisma.project.update({ where: { id: project.id }, data: { updatedAt: new Date() } });
    }
    res.status(204).end();
  } catch (e) { next(e); }
});
