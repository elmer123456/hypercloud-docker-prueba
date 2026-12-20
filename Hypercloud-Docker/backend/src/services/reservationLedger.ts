import { randomUUID } from 'node:crypto';

export type ReservationRequest = {
  id: string;
  accountId: string;
  bytes: bigint;
};

type Reservation = ReservationRequest & {
  expiresAt: number;
};

/**
 * Process-local reservation leases. Releases are keyed by lease ID, so a
 * repeated cleanup cannot accidentally release another upload's bytes.
 */
export class ReservationLedger {
  private readonly leases = new Map<string, Reservation>();
  private readonly totals = new Map<string, bigint>();

  constructor(
    private readonly ttlMs = 6 * 60 * 60 * 1000,
    private readonly now: () => number = Date.now,
    private readonly createId: () => string = randomUUID,
  ) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error('Reservation TTL must be a positive finite number.');
    }
  }

  reserve(accountId: string, bytes: bigint, id = this.createId()): string {
    this.expire();
    this.validate(accountId, bytes, id);

    const current = this.leases.get(id);
    if (current) {
      if (current.accountId !== accountId || current.bytes !== bytes) {
        throw new Error(`Reservation lease conflict: ${id}`);
      }
      current.expiresAt = this.now() + this.ttlMs;
      return id;
    }

    this.insert({ id, accountId, bytes });
    return id;
  }

  reserveIfWithin(
    accountId: string,
    bytes: bigint,
    maximumReserved: bigint,
    id = this.createId(),
  ): string | null {
    this.expire();
    this.validate(accountId, bytes, id);
    if (maximumReserved < 0n) throw new Error('Reservation cap cannot be negative.');

    const current = this.leases.get(id);
    if (current) {
      if (current.accountId !== accountId || current.bytes !== bytes) {
        throw new Error(`Reservation lease conflict: ${id}`);
      }
      current.expiresAt = this.now() + this.ttlMs;
      return id;
    }

    if (this.reserved(accountId) + bytes > maximumReserved) return null;
    this.insert({ id, accountId, bytes });
    return id;
  }

  reserveBatchIfWithin(
    requests: ReservationRequest[],
    maximumReservedByAccount: ReadonlyMap<string, bigint>,
  ): boolean {
    this.expire();

    const requestedByAccount = new Map<string, bigint>();
    const requestIds = new Set<string>();
    for (const request of requests) {
      this.validate(request.accountId, request.bytes, request.id);
      if (requestIds.has(request.id)) throw new Error(`Duplicate reservation lease: ${request.id}`);
      requestIds.add(request.id);

      const current = this.leases.get(request.id);
      if (current && (current.accountId !== request.accountId || current.bytes !== request.bytes)) {
        throw new Error(`Reservation lease conflict: ${request.id}`);
      }
      if (!current) {
        requestedByAccount.set(
          request.accountId,
          (requestedByAccount.get(request.accountId) || 0n) + request.bytes,
        );
      }
    }

    for (const [accountId, requested] of requestedByAccount) {
      const cap = maximumReservedByAccount.get(accountId);
      if (cap === undefined || cap < 0n || this.reserved(accountId) + requested > cap) return false;
    }

    for (const request of requests) this.reserve(request.accountId, request.bytes, request.id);
    return true;
  }

  renew(id: string): boolean {
    this.expire();
    const lease = this.leases.get(id);
    if (!lease) return false;
    lease.expiresAt = this.now() + this.ttlMs;
    return true;
  }

  release(id: string): boolean {
    const lease = this.leases.get(id);
    if (!lease) return false;
    this.leases.delete(id);
    const remaining = (this.totals.get(lease.accountId) || 0n) - lease.bytes;
    if (remaining > 0n) this.totals.set(lease.accountId, remaining);
    else this.totals.delete(lease.accountId);
    return true;
  }

  reserved(accountId: string): bigint {
    this.expire();
    return this.totals.get(accountId) || 0n;
  }

  releaseExpired(): number {
    return this.expire();
  }

  private insert(request: ReservationRequest): void {
    this.leases.set(request.id, {
      ...request,
      expiresAt: this.now() + this.ttlMs,
    });
    this.totals.set(
      request.accountId,
      (this.totals.get(request.accountId) || 0n) + request.bytes,
    );
  }

  private validate(accountId: string, bytes: bigint, id: string): void {
    if (!accountId.trim()) throw new Error('Reservation account ID is required.');
    if (bytes < 0n) throw new Error('Reservation bytes cannot be negative.');
    if (!id.trim()) throw new Error('Reservation lease ID is required.');
  }

  private expire(): number {
    const now = this.now();
    let released = 0;
    for (const [id, lease] of this.leases) {
      if (lease.expiresAt <= now && this.release(id)) released += 1;
    }
    return released;
  }
}