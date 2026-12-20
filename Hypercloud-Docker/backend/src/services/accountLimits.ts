import type { Prisma } from '@prisma/client';
import { prisma } from '../lib.js';

export class AccountLimitReached extends Error {
  readonly code = 'ACCOUNT_LIMIT_REACHED';
  constructor(readonly limit: number, readonly connected: number) {
    super(`Este plan permite ${limit} cuentas y ya hay ${connected} conectadas.`);
    this.name = 'AccountLimitReached';
  }
}

export type AccountPlan = 'trial' | 'premium' | 'enterprise' | 'custom' | 'legacy';

export function accountPlanForLimit(limit: number | null): AccountPlan {
  if (limit === null) return 'legacy';
  if (limit === 5) return 'trial';
  if (limit === 25) return 'premium';
  if (limit === 100) return 'enterprise';
  return 'custom';
}

type AccountCreateData = Omit<Prisma.DrimeAccountUncheckedCreateInput, 'userId' | 'provider' | 'email'>;
type AccountUpdateData = Prisma.DrimeAccountUpdateInput;

// Sync jobs can revisit the same users thousands of times. Cache only the
// eligible account IDs; connection creation still checks the limit in SQL.
// A plan downgrade takes effect in the worker within at most 30 seconds.
const PLAN_CACHE_TTL_MS = 30_000;
const planEligibilityCache = new Map<string, {
  expiresAt: number;
  promise: Promise<Set<string> | null>;
}>();

/** Serialize connections per user to prevent parallel requests exceeding the plan limit. */
export async function upsertConnectedAccount(input: {
  userId: string;
  provider: string;
  email: string;
  createData: AccountCreateData;
  updateData: AccountUpdateData;
}) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
    const existing = await tx.drimeAccount.findFirst({
      where: { userId: input.userId, provider: input.provider, email: input.email },
      select: { id: true },
    });
    if (existing) {
      return {
        account: await tx.drimeAccount.update({ where: { id: existing.id }, data: input.updateData }),
        updated: true,
      };
    }

    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { accountLimit: true } });
    const connected = await tx.drimeAccount.count({ where: { userId: input.userId } });
    if (user.accountLimit !== null && connected >= user.accountLimit) {
      throw new AccountLimitReached(user.accountLimit, connected);
    }
    return {
      account: await tx.drimeAccount.create({
        data: { userId: input.userId, provider: input.provider, email: input.email, ...input.createData },
      }),
      updated: false,
    };
  });
}

export async function getAccountCapacity(userId: string) {
  const [user, connected] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { accountLimit: true } }),
    prisma.drimeAccount.count({ where: { userId } }),
  ]);
  const limit = user?.accountLimit ?? null;
  return {
    plan: accountPlanForLimit(limit),
    connected,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - connected),
    canConnect: limit === null || connected < limit,
  };
}

/** Only the oldest accounts within the assigned tier may run sync jobs after a downgrade. */
export async function isAccountWithinPlan(userId: string, accountId: string) {
  const now = Date.now();
  let cached = planEligibilityCache.get(userId);
  if (!cached || cached.expiresAt <= now) {
    if (planEligibilityCache.size > 5_000) {
      for (const [key, value] of planEligibilityCache) {
        if (value.expiresAt <= now) planEligibilityCache.delete(key);
      }
    }
    const promise = (async () => {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { accountLimit: true } });
      if (!user) return new Set<string>();
      if (user.accountLimit === null) return null;
      const allowed = await prisma.drimeAccount.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: user.accountLimit,
        select: { id: true },
      });
      return new Set(allowed.map(account => account.id));
    })();
    cached = { expiresAt: now + PLAN_CACHE_TTL_MS, promise };
    planEligibilityCache.set(userId, cached);
  }

  try {
    const allowed = await cached.promise;
    return allowed === null || allowed.has(accountId);
  } catch (error) {
    if (planEligibilityCache.get(userId) === cached) planEligibilityCache.delete(userId);
    throw error;
  }
}
