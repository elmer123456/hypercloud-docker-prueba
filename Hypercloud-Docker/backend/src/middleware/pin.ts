import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config.js';
import { prisma } from '../lib.js';

export const requirePin: RequestHandler = async (req, res, next) => {
  const token = req.header('x-hypercloud-pin');
  if (!token || !req.userId) return res.status(423).json({ error: 'PIN_REQUIRED' });

  try {
    const claims = jwt.verify(token, `${env.JWT_SECRET}:pin-access`) as jwt.JwtPayload;
    if (claims.sub !== req.userId || claims.scope !== 'sensitive' || typeof claims.pv !== 'number') {
      return res.status(423).json({ error: 'PIN_REQUIRED' });
    }
    const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { pinVersion: true } });
    if (!user || user.pinVersion !== claims.pv) return res.status(423).json({ error: 'PIN_REQUIRED' });
    next();
  } catch {
    return res.status(423).json({ error: 'PIN_REQUIRED' });
  }
};