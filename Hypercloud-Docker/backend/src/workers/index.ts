import { Worker } from 'bullmq';
import { connection, prisma, syncQueue } from '../lib.js';
import { accountManager } from '../services/accountManager.js';
import { keepAliveAll } from '../services/keepalive.js';
import { quickSync, reportSyncError, syncAccount } from './syncAccount.js';

const configuredInterval = (value: string | undefined, fallback: number, minimum: number) =>
  Math.max(minimum, Number(value) || fallback);
// LOW_COST_MODE reduces background provider/API and database traffic. It does
// not remove the need for PostgreSQL or Redis; users can still sync on demand.
const LOW_COST_MODE = process.env.LOW_COST_MODE === 'true';
const QUICK_MS = configuredInterval(
  process.env.QUICK_SYNC_MS,
  LOW_COST_MODE ? 60 * 60_000 : 5 * 60_000,
  60_000,
);
const FULL_MS = configuredInterval(
  process.env.SYNC_INTERVAL_MS,
  LOW_COST_MODE ? 7 * 24 * 60 * 60_000 : 24 * 60 * 60_000,
  60 * 60_000,
);
const CONCURRENCY = Math.max(1, Math.min(20, Number(process.env.SYNC_CONCURRENCY) || 5));
const ENQUEUE_JITTER_CAP_MS = LOW_COST_MODE ? 10 * 60_000 : 30_000;
const KEEPALIVE_MS = LOW_COST_MODE ? 24 * 60 * 60_000 : 60 * 60_000;

new Worker('sync', async job => {
  const accountId = job.data.accountId;
  const startedAt = Date.now();
  try {
    const result = job.name === 'quick'
      ? await quickSync(accountId)
      : await syncAccount(accountId, String(job.id || '').startsWith('full-'));
    console.log(JSON.stringify({
      event: 'sync_complete', kind: job.name, accountId,
      queueWaitMs: job.processedOn && job.timestamp ? job.processedOn - job.timestamp : null,
      durationMs: Date.now() - startedAt, attempt: job.attemptsMade + 1, result,
    }));
    return result;
  } catch (error: any) {
    if (job.name !== 'quick' || error?.response?.status === 401 || error?.response?.status === 403) {
      await reportSyncError(accountId, error);
    }
    console.error(JSON.stringify({
      event: 'sync_error', kind: job.name, accountId,
      status: error?.response?.status || null,
      message: error?.message || 'error', attempt: job.attemptsMade + 1,
    }));
    throw error;
  }
}, { connection, concurrency: CONCURRENCY, lockDuration: 600_000 });

new Worker('notification', async () => {
  const accounts = await prisma.drimeAccount.findMany({ where: { isActive: true } });
  for (const account of accounts) {
    if (account.totalSpace === 0n) continue;
    if (account.usedSpace * 100n >= account.totalSpace * 90n && !account.isBlocked) {
      await accountManager.block(account.id);
    }
  }
}, { connection });

new Worker('stats', async () => {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const groups = await prisma.file.groupBy({
    by: ['accountId'], where: { uploadedAt: { gte: day } },
    _count: { id: true }, _sum: { size: true },
  });
  for (const group of groups) {
    await prisma.usageStat.upsert({
      where: { accountId_date: { accountId: group.accountId, date: day } },
      create: { accountId: group.accountId, date: day, filesAdded: group._count.id, bytesUploaded: group._sum.size || 0n },
      update: { filesAdded: group._count.id, bytesUploaded: group._sum.size || 0n },
    });
  }
}, { connection });

async function enqueue(kind: 'quick' | 'full') {
  const intervalMs = kind === 'quick' ? QUICK_MS : FULL_MS;
  const retentionSeconds = Math.ceil(intervalMs / 1000) * 2;
  const bucket = Math.floor(Date.now() / intervalMs);
  try {
    let cursor: string | undefined;
    while (true) {
      const accounts = await prisma.drimeAccount.findMany({
        where: { isActive: true, ...(cursor ? { id: { gt: cursor } } : {}) },
        select: { id: true }, orderBy: { id: 'asc' }, take: 250,
      });
      if (!accounts.length) break;
      for (const account of accounts) {
        await syncQueue.add(kind === 'quick' ? 'quick' : 'account-sync', { accountId: account.id }, {
          jobId: `${kind}-${account.id}-${bucket}`,
          delay: Math.floor(Math.random() * Math.min(ENQUEUE_JITTER_CAP_MS, intervalMs / 10)),
          attempts: 5,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: { age: retentionSeconds },
          removeOnFail: { age: 86_400 },
        });
      }
      cursor = accounts[accounts.length - 1].id;
      if (accounts.length < 250) break;
    }
  } catch (error: any) {
    console.error(JSON.stringify({ event: 'sync_enqueue_error', kind, message: error?.message || 'error' }));
  }
}

enqueue('full');
setTimeout(() => {
  void enqueue('quick');
  setInterval(() => void enqueue('quick'), QUICK_MS);
}, LOW_COST_MODE ? QUICK_MS : 30_000);
setInterval(() => void enqueue('full'), FULL_MS);
setTimeout(() => {
  void keepAliveAll();
  setInterval(() => void keepAliveAll(), KEEPALIVE_MS);
}, LOW_COST_MODE ? 15 * 60_000 : 60_000);
console.log(JSON.stringify({
  event: 'workers_ready',
  lowCostMode: LOW_COST_MODE,
  quickIntervalMs: QUICK_MS,
  fullIntervalMs: FULL_MS,
  keepaliveIntervalMs: KEEPALIVE_MS,
  concurrency: CONCURRENCY,
}));
