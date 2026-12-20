import { prisma } from '../lib.js';
import { ReservationLedger, type ReservationRequest } from './reservationLedger.js';

export class NoSpaceError extends Error {
  readonly code = 'NO_SPACE_AVAILABLE';

  constructor() {
    super('No account has enough available space');
    this.name = 'NoSpaceError';
  }
}

const RESERVATION_TTL_MS = 6 * 60 * 60 * 1000;
const reservations = new ReservationLedger(RESERVATION_TTL_MS);

export const reservedOf = (accountId: string): bigint => reservations.reserved(accountId);

export class AccountManager {
  reserve(accountId: string, bytes: bigint, leaseId: string): string {
    return reservations.reserve(accountId, bytes, leaseId);
  }

  reserveIfWithin(
    accountId: string,
    bytes: bigint,
    maximumReserved: bigint,
    leaseId: string,
  ): string | null {
    return reservations.reserveIfWithin(accountId, bytes, maximumReserved, leaseId);
  }

  reserveBatchIfWithin(
    requests: ReservationRequest[],
    maximumReservedByAccount: ReadonlyMap<string, bigint>,
  ): boolean {
    return reservations.reserveBatchIfWithin(requests, maximumReservedByAccount);
  }

  renew(leaseId: string): boolean {
    return reservations.renew(leaseId);
  }

  release(leaseId: string): boolean {
    return reservations.release(leaseId);
  }

  cleanupExpiredReservations(): number {
    return reservations.releaseExpired();
  }

  async applyQuota(accountId: string, total: bigint, used: bigint) {
    const available = total > used ? total - used : 0n;
    const account = await prisma.drimeAccount.findUnique({
      where: { id: accountId },
      select: { user: { select: { uploadThreshold: true } } },
    });
    const threshold = BigInt(account?.user.uploadThreshold ?? 95);
    const isBlocked = total === 0n || used * 100n >= total * threshold;

    return prisma.drimeAccount.update({
      where: { id: accountId },
      data: { totalSpace: total, usedSpace: used, availableSpace: available, isBlocked },
    });
  }

  /**
   * Selects and reserves synchronously after the database reads. Because no
   * await occurs between selection and reservation, concurrent requests in
   * this process observe the prior lease before they can select the same bytes.
   */
  async selectAndReserveBestAccount(
    userId: string,
    fileSize: bigint,
    leaseId: string,
    excluded: string[] = [],
    prefer: string[] = [],
  ) {
    const [user, accounts] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { uploadThreshold: true, uploadStrategy: true },
      }),
      prisma.drimeAccount.findMany({
        where: {
          userId,
          isActive: true,
          allowUploads: true,
          isBlocked: false,
          id: { notIn: excluded },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const threshold = BigInt(user?.uploadThreshold ?? 95);
    const fits = accounts.filter(account => {
      if (account.totalSpace <= 0n) return false;
      const used = account.usedSpace + reservedOf(account.id) + fileSize;
      return used * 100n <= account.totalSpace * threshold;
    });

    if (!fits.length) throw new NoSpaceError();

    let selected = fits[0];
    for (const preferredId of prefer) {
      const match = fits.find(account => account.id === preferredId);
      if (match) {
        selected = match;
        break;
      }
    }

    if (!prefer.some(id => id === selected.id) && user?.uploadStrategy === 'balance') {
      selected = [...fits].sort((a, b) => {
        const aFree = a.availableSpace - reservedOf(a.id);
        const bFree = b.availableSpace - reservedOf(b.id);
        return aFree === bFree ? 0 : aFree > bFree ? -1 : 1;
      })[0];
    }

    this.reserve(selected.id, fileSize, leaseId);
    return selected;
  }

  /**
   * Read-only selection retained for callers that do not start an upload.
   */
  async selectBestAccount(
    userId: string,
    fileSize: bigint,
    excluded: string[] = [],
    prefer: string[] = [],
  ) {
    const [user, accounts] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { uploadThreshold: true, uploadStrategy: true },
      }),
      prisma.drimeAccount.findMany({
        where: {
          userId,
          isActive: true,
          allowUploads: true,
          isBlocked: false,
          id: { notIn: excluded },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const threshold = BigInt(user?.uploadThreshold ?? 95);
    const fits = accounts.filter(account => {
      if (account.totalSpace <= 0n) return false;
      const used = account.usedSpace + reservedOf(account.id) + fileSize;
      return used * 100n <= account.totalSpace * threshold;
    });
    if (!fits.length) throw new NoSpaceError();

    for (const preferredId of prefer) {
      const match = fits.find(account => account.id === preferredId);
      if (match) return match;
    }

    if (user?.uploadStrategy === 'balance') {
      return [...fits].sort((a, b) => {
        const aFree = a.availableSpace - reservedOf(a.id);
        const bFree = b.availableSpace - reservedOf(b.id);
        return aFree === bFree ? 0 : aFree > bFree ? -1 : 1;
      })[0];
    }
    return fits[0];
  }

  async block(accountId: string) {
    return prisma.drimeAccount.update({
      where: { id: accountId },
      data: { isBlocked: true },
    });
  }

  async unblock(accountId: string) {
    return prisma.drimeAccount.update({
      where: { id: accountId },
      data: { isBlocked: false },
    });
  }
}

export const accountManager = new AccountManager();