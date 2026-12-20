import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config.js';
import { prisma } from '../lib.js';

export const adminAuth: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) return res.status(401).json({ error: 'ADMIN_UNAUTHORIZED' });
  try {
    const claims = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
    if (claims.scope !== 'admin' || !claims.sub) {
      return res.status(401).json({ error: 'ADMIN_UNAUTHORIZED' });
    }
    const admin = await prisma.adminUser.findUnique({
      where: { id: claims.sub },
      select: { id: true, isActive: true },
    });
    if (!admin?.isActive) return res.status(401).json({ error: 'ADMIN_UNAUTHORIZED' });
    (req as typeof req & { adminId?: string }).adminId = admin.id;
    next();
  } catch {
    return res.status(401).json({ error: 'ADMIN_UNAUTHORIZED' });
  }
};