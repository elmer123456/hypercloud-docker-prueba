import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { asyncHandler, prisma } from '../lib.js';
import { env } from '../config.js';
import { auth } from '../middleware/auth.js';
import crypto from 'node:crypto';
import { decryptToken, encryptToken } from '../crypto.js';
import { sendSecurityCode } from '../services/mailer.js';
import { createRecoverySecret, recoveryOtpAuthUri, verifyTotpCode } from '../services/totp.js';

export const authRouter = Router();

const credentials = z.object({
  email: z.string().email(),
  password: z.string().min(10),
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10).max(200),
});

function issueActivationToken(userId: string) {
  return jwt.sign({ scope: 'activation' }, env.JWT_SECRET, {
    subject: userId,
    expiresIn: '30m',
  });
}

function issueToken(userId: string, authVersion: number) {
  return jwt.sign({ av: authVersion }, env.JWT_SECRET, {
    subject: userId,
    expiresIn: '7d',
  });
}

function deviceDigest(deviceId: string) {
  return crypto.createHmac('sha256', env.JWT_SECRET).update(`login-device:${deviceId}`).digest('hex');
}
function emailCodeDigest(challengeId: string, code: string) {
  return crypto.createHmac('sha256', env.JWT_SECRET).update(`login-mfa:${challengeId}:${code}`).digest('hex');
}
function secureEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function maskEmail(email: string) {
  return email.replace(/^(.{1,2}).*(@.*)$/u, '$1•••$2');
}

authRouter.post('/register', async (req, res, next) => {
  try {
     const parsed = credentials.extend({ activationCode: z.string().trim().max(32).optional() }).safeParse(req.body);
if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
if (env.ALLOW_REGISTRATION === 'false') {
return res.status(403).json({ error: 'REGISTRATION_CLOSED' });
}

const email = parsed.data.email.toLowerCase();
if (await prisma.user.findUnique({ where: { email } })) {
return res.status(409).json({ error: 'EMAIL_IN_USE' });
}
const passwordHash = await bcrypt.hash(parsed.data.password, 12);
const normalizedCode = parsed.data.activationCode?.toUpperCase().replace(/[^A-Z0-9]/gu, '');
if (parsed.data.activationCode && normalizedCode?.length !== 12) {
return res.status(400).json({ error: 'INVALID_ACTIVATION_CODE' });
}

if (normalizedCode) {
const codeHash = crypto.createHmac('sha256', env.JWT_SECRET).update(normalizedCode).digest('hex');
const now = new Date();
const result = await prisma.$transaction(async tx => {
const code = await tx.activationCode.findUnique({ where: { codeHash } });
if (!code || code.revokedAt || code.expiresAt && code.expiresAt <= now || code.useCount >= code.maxUses) {
return { error: 'INVALID_ACTIVATION_CODE' as const };
}
const claimed = await tx.activationCode.updateMany({
where: { id: code.id, useCount: { lt: 1 }, revokedAt: null, expiresAt: { gt: now } },
data: { useCount: { increment: 1 } },
});
if (claimed.count !== 1) return { error: 'INVALID_ACTIVATION_CODE' as const };
const user = await tx.user.create({
data: { email, passwordHash, activatedAt: now },
select: { id: true, authVersion: true },
});
await tx.activationCodeRedemption.create({ data: { codeId: code.id, userId: user.id } });
return user;
});
if ('error' in result) return res.status(400).json({ error: result.error });
return res.status(201).json({ token: issueToken(result.id, result.authVersion), activated: true });
}

// Local-only package: registration does not require online activation.
const user = await prisma.user.create({
  data: { email, passwordHash, activatedAt: new Date() },
  select: { id: true, authVersion: true },
});
res.status(201).json({ token: issueToken(user.id, user.authVersion), activated: true });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = credentials.extend({ deviceId: z.string().uuid().optional() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });

    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
      select: {
        id: true, email: true, passwordHash: true, authVersion: true, activatedAt: true, isSuspended: true,
        loginMfaMode: true, loginMfaFrequency: true, loginTotpSecretEncrypted: true, loginTotpLastStep: true,
      },
    });
    if (!user || !await bcrypt.compare(parsed.data.password, user.passwordHash)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    if (user.isSuspended) return res.status(403).json({ error: 'ACCOUNT_SUSPENDED' });
    if (!user.activatedAt) {
      return res.json({
        activationRequired: true,
        activationToken: issueActivationToken(user.id),
      });
    }
    if (user.loginMfaMode !== 'none') {
      if (!parsed.data.deviceId) return res.status(400).json({ error: 'MFA_DEVICE_REQUIRED' });
      if (['totp', 'both'].includes(user.loginMfaMode) && !user.loginTotpSecretEncrypted) {
        return res.status(409).json({ error: 'MFA_TOTP_NOT_CONFIGURED' });
      }
      const deviceHash = deviceDigest(parsed.data.deviceId);
      if (user.loginMfaFrequency !== 'every_login') {
        const trusted = await prisma.trustedLoginDevice.findFirst({
          where: { userId: user.id, deviceHash, trustedUntil: { gt: new Date() } },
        });
        if (trusted) {
          await prisma.trustedLoginDevice.update({ where: { id: trusted.id }, data: { lastUsedAt: new Date() } });
          return res.json({ token: issueToken(user.id, user.authVersion) });
        }
      }

      const challengeId = crypto.randomUUID();
      const emailCode = ['email', 'both'].includes(user.loginMfaMode)
        ? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
        : null;
      await prisma.loginMfaChallenge.deleteMany({ where: { userId: user.id, usedAt: null } });
      await prisma.loginMfaChallenge.create({
        data: {
          id: challengeId,
          userId: user.id,
          deviceHash,
          codeHash: emailCode ? emailCodeDigest(challengeId, emailCode) : null,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });
      if (emailCode) {
        try {
          await sendSecurityCode(user.email, emailCode, 'login');
        } catch {
          await prisma.loginMfaChallenge.delete({ where: { id: challengeId } }).catch(() => {});
          return res.status(503).json({ error: 'EMAIL_DELIVERY_UNAVAILABLE' });
        }
      }
      return res.json({
        mfaRequired: true,
        challengeId,
        method: user.loginMfaMode,
        frequency: user.loginMfaFrequency,
        emailHint: emailCode ? maskEmail(user.email) : undefined,
      });
    }
    res.json({ token: issueToken(user.id, user.authVersion) });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login/verify-mfa', async (req, res, next) => {
  try {
    const parsed = z.object({
      challengeId: z.string().uuid(),
      deviceId: z.string().uuid(),
      emailCode: z.string().regex(/^\d{6}$/u).optional(),
      totpCode: z.string().regex(/^\d{6}$/u).optional(),
      rememberDevice: z.boolean().default(false),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const challenge = await prisma.loginMfaChallenge.findUnique({
      where: { id: parsed.data.challengeId },
      include: { user: { select: {
        id: true, authVersion: true, email: true, isSuspended: true, activatedAt: true,
        loginMfaMode: true, loginMfaFrequency: true, loginTotpSecretEncrypted: true, loginTotpLastStep: true,
      } } },
    });
    if (!challenge || challenge.usedAt || challenge.expiresAt <= new Date() || challenge.attempts >= 5) {
      return res.status(410).json({ error: 'MFA_CHALLENGE_EXPIRED' });
    }
    if (!secureEqual(challenge.deviceHash, deviceDigest(parsed.data.deviceId))) {
      return res.status(403).json({ error: 'MFA_DEVICE_MISMATCH' });
    }
    const user = challenge.user;
    if (user.isSuspended || !user.activatedAt) return res.status(403).json({ error: 'ACCOUNT_UNAVAILABLE' });
    const requiresEmail = ['email', 'both'].includes(user.loginMfaMode);
    const requiresTotp = ['totp', 'both'].includes(user.loginMfaMode);
    if (requiresEmail && (!parsed.data.emailCode || !challenge.codeHash || !secureEqual(challenge.codeHash, emailCodeDigest(challenge.id, parsed.data.emailCode)))) {
      await prisma.loginMfaChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      return res.status(403).json({ error: 'INVALID_EMAIL_CODE' });
    }
    let totpStep: number | null = null;
    if (requiresTotp) {
      if (!parsed.data.totpCode || !user.loginTotpSecretEncrypted) {
        await prisma.loginMfaChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
        return res.status(403).json({ error: 'INVALID_TOTP_CODE' });
      }
      const secret = decryptToken(user.loginTotpSecretEncrypted);
      totpStep = verifyTotpCode(secret, parsed.data.totpCode, user.loginTotpLastStep);
      if (totpStep === null) {
        await prisma.loginMfaChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
        return res.status(403).json({ error: 'INVALID_TOTP_CODE' });
      }
    }

    const deviceHash = challenge.deviceHash;
    const claimed = await prisma.$transaction(async tx => {
      if (totpStep !== null) {
        const updatedTotp = await tx.user.updateMany({
          where: { id: user.id, OR: [{ loginTotpLastStep: null }, { loginTotpLastStep: { lt: BigInt(totpStep) } }] },
          data: { loginTotpLastStep: BigInt(totpStep) },
        });
        if (updatedTotp.count !== 1) return false;
      }
      const used = await tx.loginMfaChallenge.updateMany({
        where: { id: challenge.id, userId: user.id, deviceHash, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } },
        data: { usedAt: new Date() },
      });
      if (used.count !== 1) throw new Error('MFA_CHALLENGE_ALREADY_USED');
      if (user.loginMfaFrequency !== 'every_login') {
        // The account preference is the user's explicit trust decision:
        // "new_device" means one MFA prompt per device; "remember_30_days"
        // trusts that device for 30 days after its first successful challenge.
        const duration = user.loginMfaFrequency === 'remember_30_days' ? 30 : 365;
        const trustedUntil = new Date(Date.now() + duration * 86400_000);
        await tx.trustedLoginDevice.upsert({
          where: { userId_deviceHash: { userId: user.id, deviceHash } },
          create: { userId: user.id, deviceHash, trustedUntil, lastUsedAt: new Date() },
          update: { trustedUntil, lastUsedAt: new Date() },
        });
      }
      return true;
    });
    if (!claimed) return res.status(409).json({ error: 'MFA_CODE_ALREADY_USED' });
    res.json({ token: issueToken(user.id, user.authVersion) });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/mfa', auth, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.userId! },
    select: { email: true, loginMfaMode: true, loginMfaFrequency: true, loginTotpSecretEncrypted: true },
  });
  if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json({
    emailHint: maskEmail(user.email),
    mode: user.loginMfaMode,
    frequency: user.loginMfaFrequency,
    totpConfigured: !!user.loginTotpSecretEncrypted,
    emailDeliveryConfigured: !!env.RESEND_API_KEY && !!env.MAIL_FROM,
  });
}));

authRouter.post('/mfa/totp/start', auth, async (req, res, next) => {
  try {
    const parsed = z.object({ password: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const user = await prisma.user.findUnique({ where: { id: req.userId! }, select: { email: true, passwordHash: true } });
    if (!user || !await bcrypt.compare(parsed.data.password, user.passwordHash)) {
      return res.status(403).json({ error: 'INVALID_CREDENTIALS' });
    }
    const secret = createRecoverySecret();
    await prisma.user.update({
      where: { id: req.userId! },
      data: { loginTotpPendingSecret: encryptToken(secret), loginTotpPendingUntil: new Date(Date.now() + 10 * 60_000) },
    });
    res.json({ secret, otpauthUrl: recoveryOtpAuthUri(secret, user.email), expiresInSeconds: 600 });
  } catch (error) { next(error); }
});

authRouter.post('/mfa/totp/confirm', auth, async (req, res, next) => {
  try {
    const parsed = z.object({ code: z.string().regex(/^\d{6}$/u) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { loginTotpPendingSecret: true, loginTotpPendingUntil: true },
    });
    if (!user?.loginTotpPendingSecret || !user.loginTotpPendingUntil || user.loginTotpPendingUntil <= new Date()) {
      return res.status(410).json({ error: 'TOTP_SETUP_EXPIRED' });
    }
    const secret = decryptToken(user.loginTotpPendingSecret);
    const step = verifyTotpCode(secret, parsed.data.code, null);
    if (step === null) return res.status(403).json({ error: 'INVALID_TOTP_CODE' });
    const updated = await prisma.user.updateMany({
      where: { id: req.userId!, loginTotpPendingSecret: user.loginTotpPendingSecret, loginTotpPendingUntil: user.loginTotpPendingUntil },
      data: {
        loginTotpSecretEncrypted: user.loginTotpPendingSecret,
        loginTotpPendingSecret: null,
        loginTotpPendingUntil: null,
        loginTotpLastStep: BigInt(step),
      },
    });
    if (updated.count !== 1) return res.status(409).json({ error: 'TOTP_SETUP_CHANGED' });
    res.json({ configured: true });
  } catch (error) { next(error); }
});

authRouter.put('/mfa', auth, async (req, res, next) => {
  try {
    const parsed = z.object({
      mode: z.enum(['none', 'email', 'totp', 'both']),
      frequency: z.enum(['every_login', 'new_device', 'remember_30_days']),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    if (['totp', 'both'].includes(parsed.data.mode)) {
      const user = await prisma.user.findUnique({ where: { id: req.userId! }, select: { loginTotpSecretEncrypted: true } });
      if (!user?.loginTotpSecretEncrypted) return res.status(409).json({ error: 'MFA_TOTP_NOT_CONFIGURED' });
    }
    if (['email', 'both'].includes(parsed.data.mode) && (!env.RESEND_API_KEY || !env.MAIL_FROM)) {
      return res.status(503).json({ error: 'EMAIL_DELIVERY_NOT_CONFIGURED' });
    }
    await prisma.$transaction([
      prisma.user.update({ where: { id: req.userId! }, data: { loginMfaMode: parsed.data.mode, loginMfaFrequency: parsed.data.frequency } }),
      prisma.trustedLoginDevice.deleteMany({ where: { userId: req.userId! } }),
      prisma.loginMfaChallenge.deleteMany({ where: { userId: req.userId!, usedAt: null } }),
    ]);
    res.json(parsed.data);
  } catch (error) { next(error); }
});

authRouter.get('/mfa/devices', auth, asyncHandler(async (req, res) => {
  const items = await prisma.trustedLoginDevice.findMany({
    where: { userId: req.userId!, trustedUntil: { gt: new Date() } },
    select: { id: true, createdAt: true, lastUsedAt: true, trustedUntil: true },
    orderBy: { lastUsedAt: 'desc' },
  });
  res.json(items);
}));

authRouter.delete('/mfa/devices', auth, asyncHandler(async (req, res) => {
  await prisma.trustedLoginDevice.deleteMany({ where: { userId: req.userId! } });
  res.status(204).end();
}));

authRouter.post('/activate', async (req, res, next) => {
  try {
    const parsed = z.object({
      activationToken: z.string().min(20),
      code: z.string().trim().min(8).max(80),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });

    let claims: jwt.JwtPayload;
    try {
      claims = jwt.verify(parsed.data.activationToken, env.JWT_SECRET) as jwt.JwtPayload;
    } catch {
      return res.status(401).json({ error: 'ACTIVATION_SESSION_EXPIRED' });
    }
    const userId = claims.sub;
    if (!userId || claims.scope !== 'activation') {
      return res.status(401).json({ error: 'INVALID_ACTIVATION_SESSION' });
    }
    const normalized = parsed.data.code.toUpperCase().replace(/^HC-/u, '').replace(/[^A-F0-9]/gu, '');
    if (normalized.length !== 32) return res.status(400).json({ error: 'INVALID_ACTIVATION_CODE' });
    const codeHash = crypto.createHmac('sha256', env.JWT_SECRET).update(normalized).digest('hex');
    const now = new Date();

    const result = await prisma.$transaction(async tx => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, authVersion: true, activatedAt: true, isSuspended: true },
      });
      if (!user || user.isSuspended) return { error: 'ACCOUNT_UNAVAILABLE' as const };
      if (user.activatedAt) return { authVersion: user.authVersion };

      const code = await tx.activationCode.findUnique({ where: { codeHash } });
      if (
        !code ||
        code.revokedAt ||
        (code.expiresAt && code.expiresAt <= now) ||
        code.useCount >= code.maxUses
      ) return { error: 'INVALID_ACTIVATION_CODE' as const };

      const claimed = await tx.activationCode.updateMany({
        where: {
          id: code.id,
          useCount: { lt: code.maxUses },
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: { useCount: { increment: 1 } },
      });
      if (claimed.count !== 1) return { error: 'INVALID_ACTIVATION_CODE' as const };
      const activated = await tx.user.updateMany({
        where: { id: user.id, activatedAt: null, isSuspended: false },
        data: { activatedAt: now },
      });
      if (activated.count !== 1) throw new Error('ACTIVATION_STATE_CHANGED');
      await tx.activationCodeRedemption.create({ data: { codeId: code.id, userId: user.id } });
      return { authVersion: user.authVersion };
    });

    if ('error' in result) {
      const status = result.error === 'ACCOUNT_UNAVAILABLE' ? 403 : 400;
      return res.status(status).json({ error: result.error });
    }
    res.json({ token: issueToken(userId, result.authVersion) });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/change-password', auth, async (req, res, next) => {
  try {
    const parsed = changePasswordBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });

    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { passwordHash: true },
    });
    if (!user || !await bcrypt.compare(parsed.data.currentPassword, user.passwordHash)) {
      return res.status(403).json({ error: 'INVALID_CREDENTIALS' });
    }
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return res.status(400).json({ error: 'PASSWORD_UNCHANGED' });
    }

    const updated = await prisma.user.update({
      where: { id: req.userId! },
      data: {
        passwordHash: await bcrypt.hash(parsed.data.newPassword, 12),
        authVersion: { increment: 1 },
      },
      select: { id: true, authVersion: true },
    });
    // Keep this device signed in, but invalidate all older login tokens.
    res.json({ token: issueToken(updated.id, updated.authVersion) });
  } catch (error) {
    next(error);
  }
});
