import type { RequestHandler } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { env } from '../config.js';
import { prisma } from '../lib.js';

export const auth: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) return res.status(401).json({ error: 'UNAUTHORIZED' });

  try {
    const claims = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    const userId = claims.sub;
    if (!userId) return res.status(401).json({ error: 'INVALID_TOKEN' });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, authVersion: true, activatedAt: true, isSuspended: true },
    });
    const version = claims.av;
    // Existing v1 tokens remain valid until a password change.
    if (
      !user ||
      (typeof version === 'number' ? version !== user.authVersion : user.authVersion !== 0)
    ) {
      return res.status(401).json({ error: 'INVALID_TOKEN' });
    }
    if (user.isSuspended) return res.status(403).json({ error: 'ACCOUNT_SUSPENDED' });
    if (!user.activatedAt) return res.status(403).json({ error: 'ACTIVATION_REQUIRED' });

    req.userId = user.id;
    next();
  } catch {
    return res.status(401).json({ error: 'INVALID_TOKEN' });
  }
};
