import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config.js';
import { asyncHandler, prisma } from '../lib.js';
import { decryptToken, encryptToken } from '../crypto.js';
import { adminAuth } from '../middleware/adminAuth.js';
import { sendSecurityCode } from '../services/mailer.js';
import { createRecoverySecret, recoveryOtpAuthUri, verifyTotpCode } from '../services/totp.js';

export const adminRouter = Router();
const limited = rateLimit({ windowMs: 15 * 60_000, limit: 12, standardHeaders: true, legacyHeaders: false });
const codeHash = (id: string, value: string) =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`${id}:${value}`).digest('hex');
const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};
const setupBody = z.object({
  username: z.string().trim().min(3).max(80).regex(/^[A-Za-z0-9_.-]+$/u),
  email: z.string().email().max(254),
  password: z.string().min(12).max(200),
  totpSecret: z.string().regex(/^[A-Z2-7]{24,64}$/u),
  totpCode: z.string().regex(/^\d{6}$/u),
  emailCode: z.string().regex(/^\d{6}$/u),
  challengeId: z.string().uuid(),
});

function setupAuthorized(req: any) {
  const expected = env.ADMIN_SETUP_TOKEN;
  const provided = req.header('x-admin-setup-token') || '';
  return !!expected && safeEqual(provided, expected);
}

adminRouter.get('/setup/status', asyncHandler(async (_req, res) => {
  const count = await prisma.adminUser.count();
  res.json({ needsSetup: count === 0, setupEnabled: count === 0 && !!env.ADMIN_SETUP_TOKEN });
}));

adminRouter.post('/setup/secret', limited, asyncHandler(async (req, res) => {
  if (!setupAuthorized(req)) return res.status(403).json({ error: 'ADMIN_SETUP_DISABLED' });
  if (await prisma.adminUser.count()) return res.status(409).json({ error: 'ADMIN_ALREADY_EXISTS' });
  const email = z.string().email().safeParse(req.body?.email);
  if (!email.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const secret = createRecoverySecret();
  res.json({ secret, otpauthUrl: recoveryOtpAuthUri(secret, email.data) });
}));

adminRouter.post('/setup/email', limited, asyncHandler(async (req, res) => {
  if (!setupAuthorized(req)) return res.status(403).json({ error: 'ADMIN_SETUP_DISABLED' });
  if (await prisma.adminUser.count()) return res.status(409).json({ error: 'ADMIN_ALREADY_EXISTS' });
  const parsed = z.object({ email: z.string().email().max(254) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const id = crypto.randomUUID();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.adminSetupChallenge.deleteMany({ where: { email: parsed.data.email, usedAt: null } });
  await prisma.adminSetupChallenge.create({
    data: { id, email: parsed.data.email, codeHash: codeHash(id, code), expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  try {
    await sendSecurityCode(parsed.data.email, code, 'admin setup');
    res.json({ challengeId: id, expiresInSeconds: 600 });
  } catch {
    await prisma.adminSetupChallenge.delete({ where: { id } }).catch(() => {});
    res.status(503).json({ error: 'EMAIL_DELIVERY_UNAVAILABLE' });
  }
}));

adminRouter.post('/setup', limited, asyncHandler(async (req, res) => {
  if (!setupAuthorized(req)) return res.status(403).json({ error: 'ADMIN_SETUP_DISABLED' });
  const parsed = setupBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  if (await prisma.adminUser.count()) return res.status(409).json({ error: 'ADMIN_ALREADY_EXISTS' });
  const input = parsed.data;
  const challenge = await prisma.adminSetupChallenge.findUnique({ where: { id: input.challengeId } });
  if (
    !challenge ||
    challenge.usedAt ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= 5 ||
    challenge.email.toLowerCase() !== input.email.toLowerCase()
  ) return res.status(410).json({ error: 'SETUP_CHALLENGE_EXPIRED' });
  if (!safeEqual(challenge.codeHash, codeHash(challenge.id, input.emailCode))) {
    await prisma.adminSetupChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
    return res.status(403).json({ error: 'INVALID_EMAIL_CODE' });
  }
  const step = verifyTotpCode(input.totpSecret, input.totpCode, null);
  if (step === null) return res.status(403).json({ error: 'INVALID_TOTP_CODE' });
  try {
    await prisma.$transaction(async tx => {
      if (await tx.adminUser.count()) throw new Error('ADMIN_ALREADY_EXISTS');
      await tx.adminUser.create({
        data: {
          username: input.username,
          email: input.email.toLowerCase(),
          passwordHash: await bcrypt.hash(input.password, 12),
          totpSecretEncrypted: encryptToken(input.totpSecret),
          totpLastStep: BigInt(step),
        },
      });
      await tx.adminSetupChallenge.update({ where: { id: challenge.id }, data: { usedAt: new Date() } });
    });
    res.status(201).json({ created: true });
  } catch (error: any) {
    if (error?.message === 'ADMIN_ALREADY_EXISTS') return res.status(409).json({ error: 'ADMIN_ALREADY_EXISTS' });
    if (error?.code === 'P2002') return res.status(409).json({ error: 'ADMIN_IDENTITY_IN_USE' });
    res.status(500).json({ error: 'ADMIN_SETUP_FAILED' });
  }
}));

adminRouter.post('/login', limited, asyncHandler(async (req, res) => {
  const parsed = z.object({
    username: z.string().min(1).max(254),
    password: z.string().min(1).max(200),
    totpCode: z.string().regex(/^\d{6}$/u),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const identity = parsed.data.username.toLowerCase();
  const admin = await prisma.adminUser.findFirst({
    where: { OR: [{ username: parsed.data.username }, { email: identity }], isActive: true },
  });
  if (!admin || !await bcrypt.compare(parsed.data.password, admin.passwordHash)) {
    return res.status(401).json({ error: 'INVALID_ADMIN_CREDENTIALS' });
  }
  const totpSecret = decryptToken(admin.totpSecretEncrypted);
  const step = verifyTotpCode(totpSecret, parsed.data.totpCode, admin.totpLastStep);
  if (step === null) return res.status(401).json({ error: 'INVALID_TOTP_CODE' });

  const id = crypto.randomUUID();
  const emailCode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.adminLoginChallenge.deleteMany({ where: { adminUserId: admin.id, usedAt: null } });
  await prisma.adminLoginChallenge.create({
    data: {
      id,
      adminUserId: admin.id,
      codeHash: codeHash(id, emailCode),
      totpStep: BigInt(step),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  try {
    await sendSecurityCode(admin.email, emailCode, 'admin sign-in');
    res.json({ challengeId: id, emailHint: admin.email.replace(/^(.{1,2}).*(@.*)$/u, '$1•••$2'), expiresInSeconds: 600 });
  } catch {
    await prisma.adminLoginChallenge.delete({ where: { id } }).catch(() => {});
    res.status(503).json({ error: 'EMAIL_DELIVERY_UNAVAILABLE' });
  }
}));

adminRouter.post('/login/verify-email', limited, asyncHandler(async (req, res) => {
  const parsed = z.object({ challengeId: z.string().uuid(), emailCode: z.string().regex(/^\d{6}$/u) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const c = await prisma.adminLoginChallenge.findUnique({ where: { id: parsed.data.challengeId } });
  if (!c || c.usedAt || c.expiresAt <= new Date() || c.attempts >= 5) {
    return res.status(410).json({ error: 'LOGIN_CHALLENGE_EXPIRED' });
  }
  if (!safeEqual(c.codeHash, codeHash(c.id, parsed.data.emailCode))) {
    await prisma.adminLoginChallenge.update({ where: { id: c.id }, data: { attempts: { increment: 1 } } });
    return res.status(403).json({ error: 'INVALID_EMAIL_CODE' });
  }
  const claimed = await prisma.$transaction(async tx => {
    const challenge = await tx.adminLoginChallenge.updateMany({
      where: { id: c.id, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } },
      data: { usedAt: new Date() },
    });
    if (challenge.count !== 1) return false;
    const admin = await tx.adminUser.updateMany({
      where: { id: c.adminUserId, isActive: true, OR: [{ totpLastStep: null }, { totpLastStep: { lt: c.totpStep } }] },
      data: { totpLastStep: c.totpStep, lastLoginAt: new Date() },
    });
    return admin.count === 1;
  });
  if (!claimed) return res.status(409).json({ error: 'LOGIN_CHALLENGE_USED' });
  const token = jwt.sign({ scope: 'admin' }, env.JWT_SECRET, { subject: c.adminUserId, expiresIn: '4h' });
  res.json({ token });
}));

adminRouter.use(adminAuth);

adminRouter.get('/me', asyncHandler(async (req, res) => {
  const admin = await prisma.adminUser.findUnique({
    where: { id: (req as any).adminId },
    select: { id: true, username: true, email: true },
  });
  res.json(admin);
}));

adminRouter.get('/overview', asyncHandler(async (_req, res) => {
  const [users, activeUsers, suspendedUsers, pendingUsers, codes, usableCodes, accounts] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { isSuspended: false, activatedAt: { not: null } } }),
    prisma.user.count({ where: { isSuspended: true } }),
    prisma.user.count({ where: { activatedAt: null, isSuspended: false } }),
    prisma.activationCode.count(),
    prisma.activationCode.count({ where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }),
    prisma.drimeAccount.count(),
  ]);
  res.json({ users, activeUsers, suspendedUsers, pendingUsers, codes, usableCodes, accounts });
}));

adminRouter.get('/users', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const page = Math.max(0, Math.min(10_000, Number(req.query.page || 0) || 0));
  const users = await prisma.user.findMany({
    where: q ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { id: q }] } : undefined,
    select: {
      id: true, email: true, createdAt: true, activatedAt: true, isSuspended: true, accountLimit: true,
      _count: { select: { accounts: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: page * 50,
    take: 50,
  });
  res.json({ items: users, page, pageSize: 50 });
}));

adminRouter.patch('/users/bulk', asyncHandler(async (req, res) => {
  const parsed = z.object({
    ids: z.array(z.string().uuid()).min(1).max(500),
    isSuspended: z.boolean(),
    revokeSessions: z.boolean().default(true),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const data: any = { isSuspended: parsed.data.isSuspended };
  if (parsed.data.revokeSessions) data.authVersion = { increment: 1 };
  const result = await prisma.user.updateMany({ where: { id: { in: parsed.data.ids } }, data });
  res.json({ updated: result.count });
}));

adminRouter.patch('/users/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const parsed = z.object({
    isSuspended: z.boolean().optional(),
    accountLimit: z.number().int().min(1).max(5000).nullable().optional(),
    revokeSessions: z.boolean().default(false),
  }).refine(value => value.isSuspended !== undefined || value.accountLimit !== undefined, 'No updates provided').safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const data: any = {};
  if (parsed.data.isSuspended !== undefined) data.isSuspended = parsed.data.isSuspended;
  if (parsed.data.accountLimit !== undefined) data.accountLimit = parsed.data.accountLimit;
  if (parsed.data.revokeSessions) data.authVersion = { increment: 1 };
  const updated = await prisma.user.updateMany({ where: { id: id.data }, data });
  if (!updated.count) return res.status(404).json({ error: 'USER_NOT_FOUND' });
  res.json({ updated: true });
}));

adminRouter.get('/codes', asyncHandler(async (req, res) => {
  const page = Math.max(0, Math.min(10_000, Number(req.query.page || 0) || 0));
  const codes = await prisma.activationCode.findMany({
    select: { id: true, codeLabel: true, maxUses: true, useCount: true, expiresAt: true, revokedAt: true, note: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    skip: page * 100,
    take: 100,
  });
  res.json({ items: codes, page, pageSize: 100 });
}));

adminRouter.post('/codes/generate', asyncHandler(async (req, res) => {
   const parsed = z.object({
quantity: z.coerce.number().int().min(1).max(5000),
note: z.string().trim().max(300).optional(),
}).safeParse(req.body);
if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const codes: { code: string; codeHash: string; codeLabel: string; maxUses: number; expiresAt: Date; note: string | null }[] = [];
const seen = new Set<string>();
while (codes.length < parsed.data.quantity) {
let code = '';
for (let i = 0; i < 12; i++) code += alphabet[crypto.randomInt(alphabet.length)];
const hash = crypto.createHmac('sha256', env.JWT_SECRET).update(code).digest('hex');
if (seen.has(hash)) continue;
seen.add(hash);
codes.push({ code, codeHash: hash, codeLabel: code.slice(-4), maxUses: 1, expiresAt: new Date(Date.now() + 5 * 60_000), note: parsed.data.note || null });
}
await prisma.activationCode.createMany({
data: codes.map(({ codeHash, codeLabel, maxUses, expiresAt, note }) => ({ codeHash, codeLabel, maxUses, expiresAt, note })),
});
res.status(201).json({ codes: codes.map(({ code }) => code), count: codes.length });
}));

adminRouter.post('/codes/:id/revoke', asyncHandler(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: 'INVALID_INPUT' });
  const result = await prisma.activationCode.updateMany({
    where: { id: id.data, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!result.count) return res.status(404).json({ error: 'CODE_NOT_FOUND' });
  res.json({ revoked: true });
}));