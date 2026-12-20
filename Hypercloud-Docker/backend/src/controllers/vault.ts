import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib.js';

export const vaultRouter = Router();
const configBody = z.object({
  salt: z.string().regex(/^[A-Za-z0-9_-]{20,30}$/),
  checkCiphertext: z.string().min(40).max(300),
});
const itemBody = z.object({
  serviceName: z.string().trim().min(1).max(100),
  purpose: z.string().trim().min(1).max(300),
  loginUrl: z.string().trim().max(500).url().refine(v => ['https:', 'http:'].includes(new URL(v).protocol), 'URL inválida').nullable().optional(),
  category: z.enum(['development', 'cloud', 'email', 'ai', 'other']).default('other'),
  projectId: z.string().uuid().nullable().optional(),
  encryptedPayload: z.string().min(40).max(40000),
});
const idSchema = z.string().uuid();
const rotationItem = z.object({
  id: idSchema,
  oldEncryptedPayload: z.string().min(40).max(40000),
  encryptedPayload: z.string().min(40).max(40000),
});
const rotationBody = z.object({
  currentSalt: z.string().regex(/^[A-Za-z0-9_-]{20,30}$/),
  currentCheckCiphertext: z.string().min(40).max(300),
  salt: z.string().regex(/^[A-Za-z0-9_-]{20,30}$/),
  checkCiphertext: z.string().min(40).max(300),
  entries: z.array(rotationItem).max(100),
  tokens: z.array(rotationItem).max(100),
}).superRefine((value, ctx) => {
  const allIds = [...value.entries, ...value.tokens].map(item => item.id);
  if (new Set(allIds).size !== allIds.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate rotation record.' });
  const size = value.entries.concat(value.tokens).reduce((total, item) => total + item.oldEncryptedPayload.length + item.encryptedPayload.length, 0);
  if (size > 900000) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Rotation payload is too large.' });
});

vaultRouter.get('/config', async (req, res) => {
  const config = await prisma.vaultSettings.findUnique({ where: { userId: req.userId! }, select: { salt: true, checkCiphertext: true, wrappedKey: true } });
  res.json(config ? { configured: true, salt: config.salt, checkCiphertext: config.checkCiphertext, wrappedKey: !!config.wrappedKey } : { configured: false, wrappedKey: false });
});

vaultRouter.post('/setup', async (req, res, next) => {
  try {
    const x = configBody.parse(req.body);
    const existing = await prisma.vaultSettings.findUnique({ where: { userId: req.userId! }, select: { userId: true } });
    if (existing) return res.status(409).json({ error: 'VAULT_ALREADY_CONFIGURED' });
    await prisma.vaultSettings.create({ data: { userId: req.userId!, salt: x.salt, checkCiphertext: x.checkCiphertext } });
    res.status(201).json({ configured: true });
  } catch (e) { next(e); }
});

// Re-encrypt the shared Accesses + Authenticator vault atomically. Plaintext and keys
// are never sent here; compare-and-swap checks prevent overwriting concurrent edits.
vaultRouter.post('/rotate', async (req, res, next) => {
  try {
    const x = rotationBody.parse(req.body);
    await prisma.$transaction(async tx => {
      const [settings, entries, tokens] = await Promise.all([
        tx.vaultSettings.findUnique({ where: { userId: req.userId! } }),
        tx.vaultEntry.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } }),
        tx.authenticatorToken.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } }),
      ]);
      if (!settings || settings.salt !== x.currentSalt || settings.checkCiphertext !== x.currentCheckCiphertext) {
        throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }
      const verifySet = (current: Array<{ id: string; encryptedPayload: string }>, submitted: typeof x.entries) => {
        if (current.length !== submitted.length) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
        const byId = new Map(current.map(row => [row.id, row.encryptedPayload]));
        for (const item of submitted) if (byId.get(item.id) !== item.oldEncryptedPayload) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      };
      verifySet(entries, x.entries);
      verifySet(tokens, x.tokens);
      for (const item of x.entries) {
        const result = await tx.vaultEntry.updateMany({ where: { id: item.id, userId: req.userId!, encryptedPayload: item.oldEncryptedPayload }, data: { encryptedPayload: item.encryptedPayload } });
        if (result.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }
      for (const item of x.tokens) {
        const result = await tx.authenticatorToken.updateMany({ where: { id: item.id, userId: req.userId!, encryptedPayload: item.oldEncryptedPayload }, data: { encryptedPayload: item.encryptedPayload } });
        if (result.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }
      const updated = await tx.vaultSettings.updateMany({
        where: { userId: req.userId!, salt: x.currentSalt, checkCiphertext: x.currentCheckCiphertext },
        data: { salt: x.salt, checkCiphertext: x.checkCiphertext },
      });
      if (updated.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
    });
    res.status(204).end();
  } catch (e: any) {
    if (e?.code === 'VAULT_CHANGED') return res.status(409).json({ error: 'VAULT_CHANGED', message: 'La bóveda cambió durante el proceso. Vuelve a cargarla e inténtalo otra vez.' });
    next(e);
  }
});

vaultRouter.get('/items', async (req, res) => {
  const items = await prisma.vaultEntry.findMany({
    where: { userId: req.userId! },
    select: { id: true, serviceName: true, purpose: true, loginUrl: true, category: true, projectId: true, createdAt: true, updatedAt: true },
    orderBy: [{ serviceName: 'asc' }, { updatedAt: 'desc' }],
  });
  res.json(items);
});

vaultRouter.get('/items/secrets', async (req, res) => {
  const items = await prisma.vaultEntry.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } });
  res.json(items);
});

vaultRouter.get('/items/:id/secret', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  const item = await prisma.vaultEntry.findFirst({ where: { id: req.params.id, userId: req.userId! }, select: { encryptedPayload: true } });
  if (!item) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(item);
});

async function checkProject(userId: string, projectId?: string | null) {
  if (!projectId) return true;
  return !!await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
}

vaultRouter.post('/items', async (req, res, next) => {
  try {
    const x = itemBody.parse(req.body);
    if (!await checkProject(req.userId!, x.projectId)) return res.status(400).json({ error: 'INVALID_PROJECT' });
    const item = await prisma.vaultEntry.create({ data: { ...x, userId: req.userId! } });
    res.status(201).json({ id: item.id, serviceName: item.serviceName, purpose: item.purpose, loginUrl: item.loginUrl, category: item.category, projectId: item.projectId, createdAt: item.createdAt, updatedAt: item.updatedAt });
  } catch (e) { next(e); }
});

vaultRouter.put('/items/:id', async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
    const x = itemBody.parse(req.body);
    if (!await checkProject(req.userId!, x.projectId)) return res.status(400).json({ error: 'INVALID_PROJECT' });
    const result = await prisma.vaultEntry.updateMany({ where: { id: req.params.id, userId: req.userId! }, data: x });
    if (!result.count) return res.status(404).json({ error: 'NOT_FOUND' });
    res.status(204).end();
  } catch (e) { next(e); }
});

vaultRouter.delete('/items/:id', async (req, res) => {
  if (!idSchema.safeParse(req.params.id).success) return res.status(404).json({ error: 'NOT_FOUND' });
  await prisma.vaultEntry.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
  res.status(204).end();
});
