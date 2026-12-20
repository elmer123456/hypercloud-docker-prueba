import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib.js';

export const authenticatorRouter = Router();
const tokenBody = z.object({
  serviceName: z.string().trim().min(1).max(100),
  accountLabel: z.string().trim().min(1).max(150),
  encryptedPayload: z.string().min(40).max(4000),
});
const idSchema = z.string().uuid();

authenticatorRouter.get('/tokens', async (req, res) => {
  const rows = await prisma.authenticatorToken.findMany({
    where: { userId: req.userId! },
    select: { id: true, serviceName: true, accountLabel: true, createdAt: true, updatedAt: true },
    orderBy: [{ serviceName: 'asc' }, { accountLabel: 'asc' }],
  });
  res.json(rows);
});

authenticatorRouter.get('/tokens/secrets', async (req, res) => {
  const rows = await prisma.authenticatorToken.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } });
  res.json(rows);
});

authenticatorRouter.get('/tokens/:id/secret', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  const row = await prisma.authenticatorToken.findFirst({ where: { id: req.params.id, userId: req.userId! }, select: { encryptedPayload: true } });
  if (!row) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(row);
});

authenticatorRouter.post('/tokens', async (req, res, next) => {
  try {
    const x = tokenBody.parse(req.body);
    const settings = await prisma.vaultSettings.findUnique({ where: { userId: req.userId! }, select: { userId: true } });
    if (!settings) return res.status(409).json({ error: 'VAULT_NOT_CONFIGURED', message: 'Primero crea la clave maestra del autenticador.' });
    const row = await prisma.authenticatorToken.create({ data: { ...x, userId: req.userId! } });
    res.status(201).json({ id: row.id, serviceName: row.serviceName, accountLabel: row.accountLabel, createdAt: row.createdAt, updatedAt: row.updatedAt });
  } catch (e) { next(e); }
});

authenticatorRouter.put('/tokens/:id', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
    const x = tokenBody.parse(req.body);
    const result = await prisma.authenticatorToken.updateMany({ where: { id: req.params.id, userId: req.userId! }, data: x });
    if (!result.count) return res.status(404).json({ error: 'NOT_FOUND' });
    res.status(204).end();
  } catch (e) { next(e); }
});

authenticatorRouter.delete('/tokens/:id', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  await prisma.authenticatorToken.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
  res.status(204).end();
});
