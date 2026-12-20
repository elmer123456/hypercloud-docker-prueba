import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config.js';
import { prisma } from '../lib.js';
import { decryptToken, encryptToken } from '../crypto.js';
import { requirePin } from '../middleware/pin.js';
import { createRecoverySecret, recoveryOtpAuthUri, verifyTotpCode } from '../services/totp.js';

export const pinRouter = Router();
pinRouter.use('/recovery', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
}));

const pinValue = z.string().min(4).max(12).refine(value => !/\s/u.test(value), 'El PIN no puede contener espacios.');
const pinBody = z.object({ pin: pinValue });
const changeBody = z.object({ currentPin: pinValue, newPin: pinValue });
const recoveryStartBody = z.object({ password: z.string().min(1) });
const recoveryFinishBody = z.object({
  password: z.string().min(1),
  code: z.string().regex(/^\d{6}$/),
  newPin: pinValue,
});
const encryptedRecord = z.object({
  id: z.string().uuid(),
  oldEncryptedPayload: z.string().min(40).max(40000),
  encryptedPayload: z.string().min(40).max(40000),
});
const migrateBody = z.object({
  legacySalt: z.string().regex(/^[A-Za-z0-9_-]{20,30}$/),
  legacyCheckCiphertext: z.string().min(40).max(300),
  dataKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  entries: z.array(encryptedRecord).max(100),
  tokens: z.array(encryptedRecord).max(100),
}).superRefine((value, ctx) => {
  const ids = [...value.entries, ...value.tokens].map(item => item.id);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Hay registros duplicados en la migración.' });
  }
  const size = [...value.entries, ...value.tokens].reduce(
    (total, item) => total + item.oldEncryptedPayload.length + item.encryptedPayload.length, 0,
  );
  if (size > 900000) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'La migración excede el tamaño permitido.' });
});

function issuePinToken(userId: string, pinVersion: number) {
  return jwt.sign({ scope: 'sensitive', pv: pinVersion }, `${env.JWT_SECRET}:pin-access`, {
    subject: userId,
    expiresIn: '4h',
  });
}

async function migrationRequired(userId: string) {
  const settings = await prisma.vaultSettings.findUnique({
    where: { userId },
    select: { wrappedKey: true },
  });
  return !!settings && !settings.wrappedKey;
}

pinRouter.get('/status', async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.userId! },
    select: { pinHash: true, pinRecoverySecret: true, pinRecoveryEnabledAt: true },
  });
  if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json({
    configured: !!user.pinHash,
    migrationRequired: await migrationRequired(req.userId!),
    recoveryEnabled: !!user.pinRecoverySecret && !!user.pinRecoveryEnabledAt,
  });
});

pinRouter.post('/lock', async (req, res, next) => {
  try {
    const parsed = z.object({ pinToken: z.string().min(1).max(4096) }).safeParse(req.body);
    if (!parsed.success) return res.status(204).end();

    let claims: jwt.JwtPayload;
    try {
      claims = jwt.verify(parsed.data.pinToken, `${env.JWT_SECRET}:pin-access`) as jwt.JwtPayload;
    } catch {
      return res.status(204).end();
    }
    if (claims.sub !== req.userId || claims.scope !== 'sensitive' || typeof claims.pv !== 'number') {
      return res.status(204).end();
    }

    // A delayed lock must not invalidate a newer PIN verification.
    await prisma.user.updateMany({
      where: { id: req.userId!, pinVersion: claims.pv },
      data: { pinVersion: { increment: 1 } },
    });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

pinRouter.post('/recovery/start', async (req, res, next) => {
  try {
    const parsed = recoveryStartBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { email: true, passwordHash: true, pinRecoverySecret: true, pinRecoveryEnabledAt: true },
    });
    if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!await bcrypt.compare(parsed.data.password, user.passwordHash)) {
      return res.status(403).json({ error: 'INVALID_CREDENTIALS' });
    }
    if (user.pinRecoverySecret && user.pinRecoveryEnabledAt) {
      return res.status(409).json({ error: 'PIN_RECOVERY_ALREADY_CONFIGURED' });
    }

    const secret = createRecoverySecret();
    const pendingUntil = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.user.update({
      where: { id: req.userId! },
      data: {
        pinRecoveryPendingSecret: encryptToken(secret),
        pinRecoveryPendingUntil: pendingUntil,
      },
    });
    res.json({
      secret,
      otpauthUrl: recoveryOtpAuthUri(secret, user.email),
      expiresAt: pendingUntil.toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

async function finishPinRecovery(
  req: Request,
  res: Response,
  next: NextFunction,
  activate: boolean,
) {
  try {
    const parsed = recoveryFinishBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: {
        passwordHash: true,
        pinVersion: true,
        pinRecoverySecret: true,
        pinRecoveryPendingSecret: true,
        pinRecoveryPendingUntil: true,
        pinRecoveryEnabledAt: true,
        pinRecoveryLastStep: true,
      },
    });
    if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!await bcrypt.compare(parsed.data.password, user.passwordHash)) {
      return res.status(403).json({ error: 'INVALID_CREDENTIALS' });
    }

    const encryptedSecret = activate ? user.pinRecoveryPendingSecret : user.pinRecoverySecret;
    if (!encryptedSecret || (!activate && !user.pinRecoveryEnabledAt)) {
      return res.status(409).json({ error: 'PIN_RECOVERY_NOT_CONFIGURED' });
    }
    if (activate && (!user.pinRecoveryPendingUntil || user.pinRecoveryPendingUntil <= new Date())) {
      return res.status(410).json({ error: 'PIN_RECOVERY_SETUP_EXPIRED' });
    }

    const secret = decryptToken(encryptedSecret);
    const step = verifyTotpCode(secret, parsed.data.code, activate ? null : user.pinRecoveryLastStep);
    if (step === null) return res.status(403).json({ error: 'INVALID_RECOVERY_CODE' });

    const data = {
      pinHash: await bcrypt.hash(parsed.data.newPin, 12),
      pinVersion: { increment: 1 },
      pinFailedAttempts: 0,
      pinLockedUntil: null,
      pinRecoverySecret: activate ? encryptedSecret : user.pinRecoverySecret,
      pinRecoveryEnabledAt: activate ? new Date() : user.pinRecoveryEnabledAt,
      pinRecoveryPendingSecret: null,
      pinRecoveryPendingUntil: null,
      pinRecoveryLastStep: BigInt(step),
    };
    const updatedCount = await prisma.user.updateMany({
      where: activate
        ? {
            id: req.userId!,
            pinRecoveryPendingSecret: encryptedSecret,
            pinRecoveryPendingUntil: user.pinRecoveryPendingUntil!,
          }
        : {
            id: req.userId!,
            pinRecoverySecret: encryptedSecret,
            pinRecoveryEnabledAt: user.pinRecoveryEnabledAt!,
            pinRecoveryLastStep: user.pinRecoveryLastStep,
          },
      data,
    });
    if (updatedCount.count !== 1) {
      return res.status(409).json({ error: 'PIN_RECOVERY_CHANGED' });
    }

    const updated = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { pinVersion: true },
    });
    res.json({
      pinToken: issuePinToken(req.userId!, updated?.pinVersion ?? user.pinVersion + 1),
      migrationRequired: await migrationRequired(req.userId!),
    });
  } catch (error) {
    next(error);
  }
}

pinRouter.post('/recovery/activate', (req, res, next) => {
  void finishPinRecovery(req, res, next, true);
});

pinRouter.post('/recovery/reset', (req, res, next) => {
  void finishPinRecovery(req, res, next, false);
});

pinRouter.post('/setup', async (req, res, next) => {
  try {
    const { pin } = pinBody.parse(req.body);
    const pinHash = await bcrypt.hash(pin, 12);
    const created = await prisma.user.updateMany({
      where: { id: req.userId!, pinHash: null },
      data: { pinHash, pinVersion: { increment: 1 }, pinFailedAttempts: 0, pinLockedUntil: null },
    });
    if (created.count !== 1) return res.status(409).json({ error: 'PIN_ALREADY_CONFIGURED' });

    let settings = await prisma.vaultSettings.findUnique({ where: { userId: req.userId! } });
    if (!settings) {
      const dataKey = crypto.randomBytes(32).toString('base64url');
      settings = await prisma.vaultSettings.create({
        data: {
          userId: req.userId!,
          salt: null,
          checkCiphertext: null,
          wrappedKey: encryptToken(dataKey),
        },
      });
    }

    const user = await prisma.user.findUnique({ where: { id: req.userId! }, select: { pinVersion: true } });
    res.status(201).json({
      pinToken: issuePinToken(req.userId!, user?.pinVersion ?? 1),
      migrationRequired: !!settings && !settings.wrappedKey,
    });
  } catch (error) {
    next(error);
  }
});

pinRouter.post('/verify', async (req, res, next) => {
  try {
    const { pin } = pinBody.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { pinHash: true, pinVersion: true, pinFailedAttempts: true, pinLockedUntil: true },
    });
    if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!user.pinHash) return res.status(409).json({ error: 'PIN_NOT_CONFIGURED' });

    const now = new Date();
    if (user.pinLockedUntil && user.pinLockedUntil > now) {
      return res.status(429).json({
        error: 'PIN_TEMPORARILY_LOCKED',
        retryAfterSeconds: Math.ceil((user.pinLockedUntil.getTime() - now.getTime()) / 1000),
      });
    }

    if (!await bcrypt.compare(pin, user.pinHash)) {
      const previousAttempts = user.pinLockedUntil ? 0 : user.pinFailedAttempts;
      const failedAttempts = previousAttempts + 1;
      const lockedUntil = failedAttempts >= 5 ? new Date(now.getTime() + 15 * 60 * 1000) : null;
      await prisma.user.update({
        where: { id: req.userId! },
        data: {
          pinFailedAttempts: lockedUntil ? 0 : failedAttempts,
          pinLockedUntil: lockedUntil,
        },
      });
      return res.status(lockedUntil ? 429 : 403).json({
        error: lockedUntil ? 'PIN_TEMPORARILY_LOCKED' : 'INVALID_PIN',
        ...(lockedUntil ? { retryAfterSeconds: 15 * 60 } : {}),
      });
    }

    await prisma.user.update({
      where: { id: req.userId! },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
    res.json({
      pinToken: issuePinToken(req.userId!, user.pinVersion),
      migrationRequired: await migrationRequired(req.userId!),
    });
  } catch (error) {
    next(error);
  }
});

pinRouter.get('/key', requirePin, async (req, res) => {
  const settings = await prisma.vaultSettings.findUnique({
    where: { userId: req.userId! },
    select: { wrappedKey: true },
  });
  if (!settings) return res.status(404).json({ error: 'VAULT_NOT_CONFIGURED' });
  if (!settings.wrappedKey) return res.status(409).json({ error: 'PIN_MIGRATION_REQUIRED' });
  res.json({ key: decryptToken(settings.wrappedKey) });
});

pinRouter.post('/change', requirePin, async (req, res, next) => {
  try {
    const { currentPin, newPin } = changeBody.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { pinHash: true, pinFailedAttempts: true, pinLockedUntil: true },
    });
    if (!user?.pinHash) return res.status(409).json({ error: 'PIN_NOT_CONFIGURED' });
    const now = new Date();
    if (user.pinLockedUntil && user.pinLockedUntil > now) {
      return res.status(429).json({
        error: 'PIN_TEMPORARILY_LOCKED',
        retryAfterSeconds: Math.ceil((user.pinLockedUntil.getTime() - now.getTime()) / 1000),
      });
    }
    if (!await bcrypt.compare(currentPin, user.pinHash)) {
      const attempts = (user.pinLockedUntil ? 0 : user.pinFailedAttempts) + 1;
      const lockedUntil = attempts >= 5 ? new Date(now.getTime() + 15 * 60 * 1000) : null;
      await prisma.user.update({
        where: { id: req.userId! },
        data: { pinFailedAttempts: lockedUntil ? 0 : attempts, pinLockedUntil: lockedUntil },
      });
      return res.status(lockedUntil ? 429 : 403).json({
        error: lockedUntil ? 'PIN_TEMPORARILY_LOCKED' : 'INVALID_PIN',
        ...(lockedUntil ? { retryAfterSeconds: 15 * 60 } : {}),
      });
    }
    const updated = await prisma.user.update({
      where: { id: req.userId! },
      data: {
        pinHash: await bcrypt.hash(newPin, 12),
        pinVersion: { increment: 1 },
        pinFailedAttempts: 0,
        pinLockedUntil: null,
      },
      select: { pinVersion: true },
    });
    res.json({ pinToken: issuePinToken(req.userId!, updated.pinVersion) });
  } catch (error) {
    next(error);
  }
});

pinRouter.post('/migrate-vault', requirePin, async (req, res, next) => {
  try {
    const x = migrateBody.parse(req.body);
    const rawKey = Buffer.from(x.dataKey, 'base64url');
    if (rawKey.length !== 32 || rawKey.toString('base64url') !== x.dataKey) {
      return res.status(400).json({ error: 'INVALID_DATA_KEY' });
    }

    const wrappedKey = encryptToken(x.dataKey);
    await prisma.$transaction(async tx => {
      const [settings, entries, tokens] = await Promise.all([
        tx.vaultSettings.findUnique({ where: { userId: req.userId! } }),
        tx.vaultEntry.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } }),
        tx.authenticatorToken.findMany({ where: { userId: req.userId! }, select: { id: true, encryptedPayload: true } }),
      ]);
      if (
        !settings || settings.wrappedKey || settings.salt !== x.legacySalt ||
        settings.checkCiphertext !== x.legacyCheckCiphertext
      ) {
        throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }

      const verifySet = (
        current: Array<{ id: string; encryptedPayload: string }>,
        submitted: typeof x.entries,
      ) => {
        if (current.length !== submitted.length) {
          throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
        }
        const byId = new Map(current.map(row => [row.id, row.encryptedPayload]));
        for (const item of submitted) {
          if (byId.get(item.id) !== item.oldEncryptedPayload) {
            throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
          }
        }
      };
      verifySet(entries, x.entries);
      verifySet(tokens, x.tokens);

      for (const item of x.entries) {
        const result = await tx.vaultEntry.updateMany({
          where: { id: item.id, userId: req.userId!, encryptedPayload: item.oldEncryptedPayload },
          data: { encryptedPayload: item.encryptedPayload },
        });
        if (result.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }
      for (const item of x.tokens) {
        const result = await tx.authenticatorToken.updateMany({
          where: { id: item.id, userId: req.userId!, encryptedPayload: item.oldEncryptedPayload },
          data: { encryptedPayload: item.encryptedPayload },
        });
        if (result.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
      }
      const updated = await tx.vaultSettings.updateMany({
        where: {
          userId: req.userId!,
          salt: x.legacySalt,
          checkCiphertext: x.legacyCheckCiphertext,
          wrappedKey: null,
        },
        data: { salt: null, checkCiphertext: null, wrappedKey },
      });
      if (updated.count !== 1) throw Object.assign(new Error('VAULT_CHANGED'), { code: 'VAULT_CHANGED' });
    });
    res.status(204).end();
  } catch (error: any) {
    if (error?.code === 'VAULT_CHANGED') {
      return res.status(409).json({ error: 'VAULT_CHANGED', message: 'La bóveda cambió durante la migración. No se aplicaron cambios; vuelve a cargar e inténtalo de nuevo.' });
    }
    next(error);
  }
});