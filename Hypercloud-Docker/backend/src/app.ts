import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config.js';
import { auth } from './middleware/auth.js';
import { requirePin } from './middleware/pin.js';
import { authRouter } from './controllers/auth.js';
import { accountsRouter } from './controllers/accounts.js';
import { filesRouter } from './controllers/files.js';
import { tagsRouter } from './controllers/tags.js';
import { sharesRouter, publicSharesRouter } from './controllers/shares.js';
import { dashboardRouter } from './controllers/dashboard.js';
import { streamRouter } from './controllers/stream.js';
import { uploadsRouter } from './controllers/uploads.js';
import { cloudsRouter, cloudsPublicRouter } from './controllers/clouds.js';
import { vaultRouter } from './controllers/vault.js';
import { projectsRouter } from './controllers/projects.js';
import { vibexRouter } from './controllers/vibex.js';
import { authenticatorRouter } from './controllers/authenticator.js';
import { pinRouter } from './controllers/pin.js';
import { adminRouter } from './controllers/admin.js';

const frontendOrigins = (env.FRONTEND_URLS || env.FRONTEND_URL)
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);
const trustedFrontendOrigins = [
  ...frontendOrigins,
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
];
const app = express();

app.set('trust proxy', 1);
app.use(
  helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false, frameguard: { action: 'deny' } }),
  express.json({ limit: '2mb' }),
);
app.use('/api/stream', cors(), streamRouter);
app.use('/api/public/shares', cors({ origin: trustedFrontendOrigins }), rateLimit({ windowMs: 60000, limit: 30 }), publicSharesRouter);
app.use(cors({ origin: trustedFrontendOrigins }), rateLimit({ windowMs: 60000, limit: 600 }));
app.get('/health', (_req, res) => res.json({ ok: true }));

app.use('/api/auth', rateLimit({ windowMs: 15 * 60000, limit: 40, standardHeaders: true, legacyHeaders: false }), authRouter);
app.use('/api/admin', rateLimit({ windowMs: 15 * 60000, limit: 80, standardHeaders: true, legacyHeaders: false }), adminRouter);
app.use('/api/clouds', rateLimit({ windowMs: 60000, limit: 30 }), cloudsPublicRouter);
app.use('/api/clouds', auth, rateLimit({ windowMs: 60000, limit: 20 }), cloudsRouter);
app.use('/api/security/pin', auth, rateLimit({ windowMs: 15 * 60000, limit: 40 }), pinRouter);

app.use('/api/accounts', auth, accountsRouter);
app.use('/api/files', auth, filesRouter);
app.use('/api/uploads', auth, uploadsRouter);
app.use('/api/tags', auth, tagsRouter);
app.use('/api/shares', auth, sharesRouter);
app.use('/api/dashboard', auth, dashboardRouter);
app.use('/api/vault', auth, requirePin, rateLimit({ windowMs: 60000, limit: 120 }), vaultRouter);
app.use('/api/projects', auth, requirePin, projectsRouter);
app.use('/api/vibex', auth, requirePin, rateLimit({ windowMs: 60000, limit: 120 }), vibexRouter);
app.use('/api/authenticator', auth, requirePin, rateLimit({ windowMs: 60000, limit: 120 }), authenticatorRouter);

app.use((err: any, _req: any, res: any, _next: any) => {
  console.error(err);
  res.status(err?.name === 'ZodError' ? 400 : 500).json({
    error: err?.code || 'INTERNAL_ERROR',
    message: env.NODE_ENV === 'production' ? undefined : err?.message,
  });
});

app.listen(env.PORT, process.env.HOST || '127.0.0.1', () => console.log(`API :${env.PORT}`));