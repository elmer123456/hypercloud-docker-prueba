import { Router, raw } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma, jsonBigInt } from "../lib.js";
import { isCapacityError, DrimeFile } from "../services/drimeClient.js";
import { driverById } from "../services/providers/index.js";
import {
  accountManager,
  NoSpaceError,
  reservedOf,
} from "../services/accountManager.js";
import { selectUploadMode } from "../services/providerTransferPolicy.js";
import {
  ensureFolder,
  cleanPath,
  joinPath,
  saveEntry,
} from "../services/folders.js";
import { contentUrl } from "../services/streamLinks.js";
import { detectType } from "../workers/syncAccount.js";
import { isAccountWithinPlan } from "../services/accountLimits.js";
import {
  deleteVirtualStorage,
  encodeVirtualStorage,
  INTERNAL_PART_PREFIX,
  VirtualStorageManifest,
} from "../services/virtualStorage.js";
export const uploadsRouter = Router();
const SIMPLE = 5 * 1024 * 1024,
  PART = 8 * 1024 * 1024,
  SHARD_SIZE = 1024 * 1024 * 1024,
  SHARDING_THRESHOLD = SHARD_SIZE,
  MAX_PARTS = 250000,
  MAX_SHARDS = 512;
type StorageShard = {
  reservationId: string;
  accountId: string;
  accountName: string;
  offset: number;
  size: number;
  name: string;
  state: any;
  parts: Map<number, string>;
  remote?: DrimeFile;
};
type Session = {
  id: string;
  reservationId: string;
  userId: string;
  accountId: string;
  accountName: string;
  name: string;
  mime: string;
  size: number;
  path: string;
  parentId: string | null;
  mode: "simple" | "multipart" | "direct" | "direct-multipart" | "sharded";
  state?: any;
  parts: Map<number, string>;
  shards?: StorageShard[];
  created: number;
  batch?: string;
  fixed?: boolean;
  simpleInProgress?: boolean;
  completing?: boolean;
  discarded?: boolean;
  remoteResult?: DrimeFile;
};
const sessions = new Map<string, Session>();
const completedUploads = new Map<string, { userId: string; at: number }>();
const batches = new Map<string, { accountId: string; at: number }>();
setInterval(() => {
  const old = Date.now() - 6 * 60 * 60 * 1000;
  const completedBefore = Date.now() - 7 * 24 * 60 * 60 * 1000;
  for (const [k, s] of sessions) if (s.created < old) void discardSession(s);
  for (const [k, b] of batches) if (b.at < old) batches.delete(k);
  for (const [k, c] of completedUploads)
    if (c.at < completedBefore) completedUploads.delete(k);
}, 600000).unref();
const clientFor = async (accountId: string) => {
  const { a, driver } = await driverById(accountId);
  return { a, client: driver };
};
const withUrl = (req: any, f: any) => {
  const u = contentUrl(req, f);
  return {
    ...f,
    ...(String(f.downloadUrl || "").startsWith("hcparts:v1:")
      ? { downloadUrl: null }
      : {}),
    contentUrl: u,
    downloadLink: u + "?download=1",
    isFolder: f.mimeType === "folder",
  };
};
const releaseReservations = (s: Session) => {
  if (s.shards?.length) {
    for (const shard of s.shards) accountManager.release(shard.reservationId);
  } else accountManager.release(s.reservationId);
};
const renewReservations = (s: Session) => {
  if (s.shards?.length) {
    return s.shards.every((shard) => accountManager.renew(shard.reservationId));
  }
  return accountManager.renew(s.reservationId);
};
async function discardSession(s: Session) {
  if (s.discarded) return;
  s.discarded = true;
  sessions.delete(s.id);
  releaseReservations(s);
  if (s.shards?.length) {
    for (const shard of s.shards) {
      try {
        const { client } = await clientFor(shard.accountId);
        await client.abort(shard.state);
      } catch {}
      if (shard.remote)
        try {
          const { client } = await clientFor(shard.accountId);
          await client.remove(shard.remote.id, false, true);
        } catch (e: any) {
          console.warn("multipart cleanup", shard.accountId, e?.message || e);
        }
    }
  } else if (s.mode === "multipart" || s.mode === "direct") {
    try {
      const { client } = await clientFor(s.accountId);
      await client.abort(s.state);
    } catch {}
  }
}
async function shardPlan(
  userId: string,
  size: number,
  path: string,
  batch?: string,
  excluded: string[] = [],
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
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const threshold = BigInt(user?.uploadThreshold ?? 95),
    preferred: string[] = [];
  const b = batch && batches.get(batch);
  if (b) preferred.push(b.accountId);
  if (path !== "/") {
    const segs = path.split("/").filter(Boolean);
    const parent = segs.length > 1 ? "/" + segs.slice(0, -1).join("/") : "/";
    const owners = await prisma.file.findMany({
      where: {
        account: { userId },
        mimeType: "folder",
        folderPath: parent,
        fileName: segs[segs.length - 1],
      },
      select: { accountId: true },
    });
    preferred.push(...owners.map((o) => o.accountId));
  }
  const eligible = [] as {
    a: (typeof accounts)[number];
    free: bigint;
    maximumReserved: bigint;
  }[];
  for (const a of accounts) {
    if (!(await isAccountWithinPlan(userId, a.id)) || a.totalSpace <= 0n)
      continue;
    const limit = (a.totalSpace * threshold) / 100n;
    const free = limit - a.usedSpace - reservedOf(a.id);
    if (free > 0n) eligible.push({ a, free, maximumReserved: limit - a.usedSpace });
  }
  const priority = new Map(preferred.map((id, i) => [id, i]));
  if (user?.uploadStrategy === "balance")
    eligible.sort((x, y) => Number(y.free - x.free));
  else
    eligible.sort(
      (x, y) => (priority.get(x.a.id) ?? 9999) - (priority.get(y.a.id) ?? 9999),
    );
  let remaining = BigInt(size),
    offset = 0;
  const plan: {
    accountId: string;
    accountName: string;
    offset: number;
    size: number;
  }[] = [];
  for (const { a, free: available } of eligible) {
    let free = available;
    while (free > 0n && remaining > 0n && plan.length < MAX_SHARDS) {
      const cap = [free, remaining, BigInt(SHARD_SIZE)].reduce((x, y) =>
        x < y ? x : y,
      );
      const amount =
        remaining <= cap ? cap : (cap / BigInt(PART)) * BigInt(PART);
      if (amount <= 0n) break;
      plan.push({
        accountId: a.id,
        accountName: a.name,
        offset,
        size: Number(amount),
      });
      offset += Number(amount);
      remaining -= amount;
      free -= amount;
    }
  }
  return {
    plan,
    remaining: Number(remaining),
    capacity: Number(BigInt(size) - remaining),
    maximumReservedByAccount: new Map(
      eligible.map(({ a, maximumReserved }) => [a.id, maximumReserved]),
    ),
  };
}
async function createShardedSession(
  userId: string,
  name: string,
  mime: string,
  size: number,
  path: string,
  batch?: string,
  excluded: string[] = [],
) {
  let lastPlan = {
    plan: [] as Awaited<ReturnType<typeof shardPlan>>["plan"],
    remaining: size,
    capacity: 0,
    maximumReservedByAccount: new Map<string, bigint>(),
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    lastPlan = await shardPlan(userId, size, path, batch, excluded);
    const { plan, remaining, capacity, maximumReservedByAccount } = lastPlan;
    if (remaining > 0 || plan.length < 2)
      return { session: null, remaining, capacity };

    const id = crypto.randomUUID();
    const reservationRequests = plan.map((shard, index) => ({
      id: `${id}:${index}`,
      accountId: shard.accountId,
      bytes: BigInt(shard.size),
    }));
    if (
      !accountManager.reserveBatchIfWithin(
        reservationRequests,
        maximumReservedByAccount,
      )
    ) {
      continue;
    }

    const shards: StorageShard[] = [];
    try {
      const { client: folderClient } = await clientFor(plan[0].accountId);
      const parentId = await ensureFolder(plan[0].accountId, folderClient, path);
      for (let index = 0; index < plan.length; index++) {
        const p = plan[index];
        const { client } = await clientFor(p.accountId);
        const remoteName = `${INTERNAL_PART_PREFIX}${id}-${index + 1}.bin`;
        const state = await client.begin(
          remoteName,
          "application/octet-stream",
          p.size,
          null,
          `${id}-${index + 1}`,
        );
        shards.push({
          ...p,
          reservationId: reservationRequests[index].id,
          name: remoteName,
          state,
          parts: new Map(),
        });
      }

      const s: Session = {
        id,
        reservationId: id,
        userId,
        accountId: plan[0].accountId,
        accountName: `${plan.length} cuentas`,
        name,
        mime,
        size,
        path,
        parentId,
        mode: "sharded",
        parts: new Map(),
        shards,
        created: Date.now(),
        batch,
      };
      sessions.set(id, s);
      if (batch) batches.set(batch, { accountId: s.accountId, at: Date.now() });
      return { session: s, remaining: 0, capacity };
    } catch (error) {
      for (const request of reservationRequests)
        accountManager.release(request.id);
      for (const shard of shards)
        try {
          const { client } = await clientFor(shard.accountId);
          await client.abort(shard.state);
        } catch {}
      throw error;
    }
  }

  return {
    session: null,
    remaining: lastPlan.remaining,
    capacity: lastPlan.capacity,
  };
}
async function pick(
  userId: string,
  size: number,
  path: string,
  batch?: string,
  excluded: string[] = [],
  target?: string,
  reservationId?: string,
) {
  if (!reservationId)
    throw new Error("An upload reservation ID is required.");
  if (target) {
    const a = await prisma.drimeAccount.findFirst({
      where: { id: target, userId },
    });
    if (!a)
      throw Object.assign(new Error("Cuenta de destino no encontrada"), {
        status: 404,
        code: "TARGET_NOT_FOUND",
      });
    if (!a.isActive || a.isBlocked)
      throw Object.assign(
        new Error(
          `La cuenta «${a.name}» está pausada o bloqueada por cuota; revisa su estado en Configuración`,
        ),
        { code: "TARGET_UNAVAILABLE" },
      );
    if (excluded.includes(a.id))
      throw Object.assign(
        new Error(`La cuenta «${a.name}» no tiene espacio suficiente`),
        { code: "TARGET_FULL" },
      );
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { uploadThreshold: true },
    });
    const threshold = BigInt(user?.uploadThreshold ?? 95);
    const maximumUsed = a.totalSpace > 0n
      ? (a.totalSpace * threshold) / 100n
      : 0n;
    const maximumReserved = a.totalSpace > 0n
      ? maximumUsed - a.usedSpace
      : 0n;
    const free = a.totalSpace - a.usedSpace - reservedOf(a.id);
    if (a.totalSpace > 0n && BigInt(size) > free)
      throw Object.assign(
        new Error(
          `La cuenta «${a.name}» no tiene espacio suficiente para este archivo`,
        ),
        { code: "TARGET_FULL" },
      );
    if (a.totalSpace > 0n) {
      const reserved = accountManager.reserveIfWithin(
        a.id,
        BigInt(size),
        maximumReserved,
        reservationId,
      );
      if (!reserved)
        throw Object.assign(
          new Error(
            `La cuenta «${a.name}» no tiene espacio suficiente para este archivo`,
          ),
          { code: "TARGET_FULL" },
        );
    } else {
      accountManager.reserve(a.id, BigInt(size), reservationId);
    }
    return a;
  }
  const prefer: string[] = [];
  const b = batch && batches.get(batch);
  if (b) prefer.push(b.accountId);
  if (path !== "/") {
    const parts = path.split("/").filter(Boolean);
    const parent = parts.length > 1 ? "/" + parts.slice(0, -1).join("/") : "/";
    const owners = await prisma.file.findMany({
      where: {
        account: { userId },
        mimeType: "folder",
        folderPath: parent,
        fileName: parts[parts.length - 1],
      },
      select: { accountId: true },
    });
    prefer.push(...owners.map((o) => o.accountId));
  }
  const acc = await accountManager.selectAndReserveBestAccount(
    userId,
    BigInt(size),
    reservationId,
    excluded,
    prefer,
  );
  if (batch) batches.set(batch, { accountId: acc.id, at: Date.now() });
  return acc;
}
uploadsRouter.post("/init", async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(1).max(255),
        size: z.coerce.number().int().min(0),
        mime: z.string().max(200).optional(),
        path: z.string().max(2000).optional(),
        batch: z.string().max(100).optional(),
        accountId: z.string().uuid().optional(),
      })
      .parse(req.body);
    const path = cleanPath(x.path);
    const name = x.name.replace(/[\\/]/g, "_");
    const mime = x.mime || "application/octet-stream";
    const excluded: string[] = [];
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        const reservationId = crypto.randomUUID();
        const acc = await pick(
          req.userId!,
          x.size,
          path,
          x.batch,
          excluded,
          x.accountId,
          reservationId,
        );
        try {
          const { client } = await clientFor(acc.id);
          const parentId = await ensureFolder(acc.id, client, path);
          const id = crypto.randomUUID();
          const mode = selectUploadMode(acc.provider, x.size, SIMPLE);
          const s: Session = {
            id,
            reservationId,
            userId: req.userId!,
            accountId: acc.id,
            accountName: acc.name,
            name,
            mime,
            size: x.size,
            path,
            parentId,
            mode,
            parts: new Map(),
            created: Date.now(),
            batch: x.batch,
            fixed: !!x.accountId,
          };
          if (
            s.mode === "multipart" ||
            s.mode === "direct" ||
            s.mode === "direct-multipart"
          )
            s.state = await client.begin(
              name,
              mime,
              x.size,
              parentId,
              s.mode === "direct" ? id : undefined,
            );
          sessions.set(s.id, s);
          return res
            .status(201)
            .json({
              id: s.id,
              mode: s.mode,
              partSize: PART,
              parts:
                s.mode === "multipart" || s.mode === "direct-multipart"
                  ? Math.max(1, Math.ceil(x.size / PART))
                  : 1,
              ...(s.mode === "direct" ? { uploadUrl: s.state?.uri } : {}),
              account: { id: acc.id, name: acc.name },
            });
        } catch (e) {
          accountManager.release(reservationId);
          if (!isCapacityError(e)) throw e;
          await accountManager.block(acc.id);
          excluded.push(acc.id);
        }
      }
    } catch (e: any) {
      if (e?.code !== "NO_SPACE_AVAILABLE") throw e;
    }
    if (!x.accountId && x.size >= SHARDING_THRESHOLD) {
      const result = await createShardedSession(
        req.userId!,
        name,
        mime,
        x.size,
        path,
        x.batch,
        excluded,
      );
      if (result.session) {
        const s = result.session;
        return res
          .status(201)
          .json({
            id: s.id,
            mode: s.mode,
            partSize: PART,
            parts: Math.max(1, Math.ceil(x.size / PART)),
            account: { id: s.accountId, name: s.accountName },
            storageAccounts: [
              ...new Set(s.shards!.map((shard) => shard.accountName)),
            ],
          });
      }
      const available = Math.max(0, result.capacity);
      return res
        .status(507)
        .json({
          error: "NO_SPACE_AVAILABLE",
          message: `El espacio disponible de tus cuentas conectadas (${available} bytes) no alcanza para este archivo. Conecta otra cuenta con espacio e inténtalo de nuevo.`,
        });
    }
    throw new NoSpaceError();
  } catch (e: any) {
    if (e?.code === "NO_SPACE_AVAILABLE")
      return res
        .status(507)
        .json({
          error: "NO_SPACE_AVAILABLE",
          message:
            "Ninguna cuenta tiene espacio suficiente; conecta otra cuenta con más espacio.",
        });
    if (
      ["TARGET_NOT_FOUND", "TARGET_UNAVAILABLE", "TARGET_FULL"].includes(
        e?.code,
      )
    )
      return res
        .status(e.code === "TARGET_NOT_FOUND" ? 404 : 507)
        .json({ error: e.code, message: e.message });
    next(e);
  }
});
const own = (req: any, res: any) => {
  const s = sessions.get(req.params.id);
  if (!s || s.userId !== req.userId) {
    res.status(404).json({ error: "UPLOAD_NOT_FOUND" });
    return null;
  }
  if (!renewReservations(s)) {
    void discardSession(s);
    res.status(404).json({ error: "UPLOAD_NOT_FOUND" });
    return null;
  }
  s.created = Date.now();
  return s;
};

uploadsRouter.get("/:id", async (req, res) => {
  const completed = completedUploads.get(req.params.id);
  if (completed && completed.userId === req.userId)
    return res.json({ id: req.params.id, status: "complete" });
  const s = own(req, res);
  if (!s) return;
  s.created = Date.now();
  res.json({
    id: s.id,
    status: "active",
    mode: s.mode,
    partSize: PART,
    parts:
      s.mode === "multipart" ||
      s.mode === "direct-multipart" ||
      s.mode === "sharded"
        ? Math.max(1, Math.ceil(s.size / PART))
        : 1,
    completedParts: [...s.parts.keys()],
    inProgress: !!s.simpleInProgress || !!s.completing,
    account: { id: s.accountId, name: s.accountName },
  });
});
uploadsRouter.get("/:id/direct-status", async (req, res, next) => {
  try {
    const s = own(req, res);
    if (!s) return;
    if (s.mode !== "direct")
      return res.status(400).json({ error: "NOT_DIRECT_UPLOAD" });
    s.created = Date.now();
    const { client } = await clientFor(s.accountId);
    if (!client.directStatus)
      return res.status(400).json({ error: "DIRECT_UPLOAD_UNSUPPORTED" });
    res.json(await client.directStatus(s.state));
  } catch (e: any) {
    if (e?.code === "DIRECT_SESSION_EXPIRED")
      return res.status(404).json({ error: "DIRECT_SESSION_EXPIRED" });
    next(e);
  }
});
async function finish(req: any, res: any, s: Session, remote: DrimeFile) {
  const f = await saveEntry(
    s.accountId,
    {
      id: remote.id,
      name: remote.name || s.name,
      file_size: remote.size || s.size,
      mime: remote.mimeType || s.mime,
      extension: remote.extension,
      hash: remote.hash,
      created_at: remote.createdAt,
      updated_at: remote.createdAt,
      type: undefined,
    },
    s.path,
  );
  if (remote.thumbnailUrl)
    await prisma.file.update({
      where: { id: f.id },
      data: { thumbnailUrl: remote.thumbnailUrl },
    });
  try {
    const a = await prisma.drimeAccount.findUnique({
      where: { id: s.accountId },
    });
    if (a) {
      if (s.mode === "direct" || s.mode === "direct-multipart") {
        const { client } = await clientFor(s.accountId);
        const quota = await client.quota();
        await accountManager.applyQuota(a.id, quota.totalSpace, quota.usedSpace);
      } else {
        const used = a.usedSpace + BigInt(s.size);
        await accountManager.applyQuota(a.id, a.totalSpace, used);
      }
    }
  } catch (error: any) {
    console.warn("upload quota refresh", s.accountId, error?.message || error);
  }
  sessions.delete(s.id);
  releaseReservations(s);
  completedUploads.set(s.id, { userId: s.userId, at: Date.now() });
  res.status(201).json(jsonBigInt(withUrl(req, f)));
}
uploadsRouter.post("/direct-complete", async (req, res, next) => {
  try {
    const x = z
      .object({
        sessionId: z.string().uuid(),
        accountId: z.string().uuid(),
        name: z.string().min(1).max(255),
        size: z.coerce.number().int().min(0),
        mime: z.string().max(200).optional(),
        path: z.string().max(2000).optional(),
      })
      .parse(req.body);
    const path = cleanPath(x.path);
    const name = x.name.replace(/[\\/]/g, "_");
    const mime = x.mime || "application/octet-stream";
    const completed = completedUploads.get(x.sessionId);
    if (completed?.userId === req.userId)
      return res.json({ id: x.sessionId, status: "complete" });
    let s = sessions.get(x.sessionId);
    if (s) {
      if (s.userId !== req.userId)
        return res.status(404).json({ error: "UPLOAD_NOT_FOUND" });
      if (
        s.mode !== "direct" ||
        s.accountId !== x.accountId ||
        s.name !== name ||
        s.size !== x.size ||
        s.path !== path ||
        s.mime !== mime
      )
        return res.status(409).json({ error: "UPLOAD_MISMATCH" });
    } else {
      const a = await prisma.drimeAccount.findFirst({
        where: { id: x.accountId, userId: req.userId },
      });
      if (!a) return res.status(404).json({ error: "ACCOUNT_NOT_FOUND" });
      if (a.provider !== "GDRIVE")
        return res.status(400).json({ error: "DIRECT_UPLOAD_UNSUPPORTED" });
      const { client } = await clientFor(a.id);
      const parentId = await ensureFolder(a.id, client, path);
      s = {
        id: x.sessionId,
        reservationId: x.sessionId,
        userId: req.userId!,
        accountId: a.id,
        accountName: a.name,
        name,
        mime,
        size: x.size,
        path,
        parentId,
        mode: "direct",
        parts: new Map(),
        created: Date.now(),
      };
    }
    if (s.completing)
      return res.status(409).json({ error: "UPLOAD_IN_PROGRESS" });
    s.completing = true;
    try {
      const { client } = await clientFor(s.accountId);
      if (!client.verifyUploadedFile)
        return res.status(400).json({ error: "DIRECT_UPLOAD_UNSUPPORTED" });
      let resultId = s.state?.result?.id;
      if (client.directStatus) {
        try {
          const status = await client.directStatus(s.state);
          if (!status.done) {
            s.completing = false;
            return res.status(409).json({ error: "DIRECT_UPLOAD_NOT_READY" });
          }
          resultId = s.state?.result?.id || resultId;
        } catch (error: any) {
          if (error?.code !== "DIRECT_SESSION_EXPIRED") throw error;
        }
      }
      const remote =
        s.remoteResult ||
        (await client.verifyUploadedFile(s.id, s.parentId, s.size, s.name, resultId));
      s.remoteResult = remote;
      return await finish(req, res, s, remote);
    } catch (e: any) {
      s.completing = false;
      if (e?.code === "DIRECT_UPLOAD_NOT_FOUND")
        return res.status(409).json({ error: "DIRECT_UPLOAD_NOT_READY" });
      throw e;
    }
  } catch (e) {
    next(e);
  }
});
uploadsRouter.post("/:id/parts/urls", async (req, res, next) => {
  try {
    const s = own(req, res);
    if (!s) return;
    if (s.mode !== "direct-multipart")
      return res.status(400).json({ error: "NOT_DIRECT_MULTIPART" });
    const count = Math.max(1, Math.ceil(s.size / PART));
    const { parts } = z
      .object({
        parts: z.array(z.number().int().positive()).min(1).max(16),
      })
      .parse(req.body);
    if (new Set(parts).size !== parts.length || parts.some((n) => n > count))
      return res.status(400).json({ error: "BAD_PART" });
    const { client } = await clientFor(s.accountId);
    if (!client.signParts)
      return res.status(400).json({ error: "DIRECT_PART_UPLOAD_UNSUPPORTED" });
    const signedParts = await client.signParts(s.state, parts);
    if (
      signedParts.length !== parts.length ||
      signedParts.some((part) => !parts.includes(part.partNumber) || !part.url)
    )
      throw new Error("INCOMPLETE_SIGNED_PART_URLS");
    s.created = Date.now();
    res.json({
      parts: signedParts.map(({ partNumber, url }) => ({
        part: partNumber,
        url,
        size: Math.min(PART, s.size - (partNumber - 1) * PART),
      })),
    });
  } catch (e) {
    next(e);
  }
});
uploadsRouter.post("/:id/parts/:n/confirm", async (req, res, next) => {
  try {
    const s = own(req, res);
    if (!s) return;
    if (s.mode !== "direct-multipart")
      return res.status(400).json({ error: "NOT_DIRECT_MULTIPART" });
    const n = Number(req.params.n);
    const count = Math.max(1, Math.ceil(s.size / PART));
    if (!Number.isInteger(n) || n < 1 || n > count)
      return res.status(400).json({ error: "BAD_PART" });
    const { etag, size } = z
      .object({
        etag: z.string().trim().min(1).max(200).refine((value) => !/[\r\n]/.test(value)),
        size: z.coerce.number().int().positive(),
      })
      .parse(req.body);
    const expected = Math.min(PART, s.size - (n - 1) * PART);
    if (size !== expected)
      return res.status(400).json({ error: "BAD_PART_SIZE" });
    s.parts.set(n, etag);
    s.created = Date.now();
    res.json({ ok: true, part: n });
  } catch (e) {
    next(e);
  }
});
uploadsRouter.put(
  "/:id/simple",
  raw({ type: () => true, limit: SIMPLE + 1024 }),
  async (req, res, next) => {
    const s = own(req, res);
    if (!s) return;
    s.created = Date.now();
    if (s.simpleInProgress)
      return res.status(409).json({ error: "UPLOAD_IN_PROGRESS" });
    s.simpleInProgress = true;
    try {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const excluded: string[] = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        const { client } = await clientFor(s.accountId);
        try {
          const remote =
            s.remoteResult ||
            (await client.uploadSimple(body, s.name, s.mime, s.parentId));
          s.remoteResult = remote;
          return await finish(req, res, s, remote);
        } catch (e) {
          if (!isCapacityError(e)) throw e;
          await accountManager.block(s.accountId);
          accountManager.release(s.reservationId);
          excluded.push(s.accountId);
          if (s.fixed) {
            await discardSession(s);
            throw Object.assign(
              new Error(`La cuenta «${s.accountName}» se quedó sin espacio`),
              { code: "TARGET_FULL" },
            );
          }
          const acc = await pick(
            s.userId,
            s.size,
            s.path,
            undefined,
            excluded,
            undefined,
            s.reservationId,
          );
          s.accountId = acc.id;
          s.accountName = acc.name;
          const c2 = await clientFor(acc.id);
          s.parentId = await ensureFolder(acc.id, c2.client, s.path);
        }
      }
      throw new NoSpaceError();
    } catch (e: any) {
      if (e?.code === "NO_SPACE_AVAILABLE") {
        await discardSession(s);
        return res
          .status(507)
          .json({
            error: "NO_SPACE_AVAILABLE",
            message: "Ninguna cuenta tiene espacio suficiente",
          });
      }
      if (
        ["TARGET_NOT_FOUND", "TARGET_UNAVAILABLE", "TARGET_FULL"].includes(
          e?.code,
        )
      )
        return res
          .status(e.code === "TARGET_NOT_FOUND" ? 404 : 507)
          .json({ error: e.code, message: e.message });
      next(e);
    } finally {
      if (sessions.has(s.id)) s.simpleInProgress = false;
    }
  },
);
uploadsRouter.put(
  "/:id/parts/:n",
  raw({ type: () => true, limit: PART + 1024 }),
  async (req, res, next) => {
    try {
      const s = own(req, res);
      if (!s) return;
      if (
        s.mode !== "multipart" &&
        s.mode !== "direct-multipart" &&
        s.mode !== "sharded"
      )
        return res.status(400).json({ error: "NOT_MULTIPART" });
      const n = Number(req.params.n);
      if (!Number.isInteger(n) || n < 1 || n > MAX_PARTS)
        return res.status(400).json({ error: "BAD_PART" });
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!body.length) return res.status(400).json({ error: "EMPTY_PART" });
      if (s.mode === "sharded") {
        const start = (n - 1) * PART,
          expected = Math.min(PART, s.size - start);
        if (start >= s.size || body.length !== expected)
          return res.status(400).json({ error: "BAD_PART_SIZE" });
        const shard = s.shards!.find(
          (item) => start >= item.offset && start < item.offset + item.size,
        );
        if (!shard || start + body.length > shard.offset + shard.size)
          return res.status(400).json({ error: "BAD_PART_BOUNDARY" });
        const localPart = Math.floor((start - shard.offset) / PART) + 1;
        const { client } = await clientFor(shard.accountId);
        const etag = await client.put(shard.state, localPart, body);
        shard.parts.set(localPart, etag);
        s.parts.set(n, etag);
        s.created = Date.now();
        return res.json({ ok: true, part: n, account: shard.accountName });
      }
      const { client } = await clientFor(s.accountId);
      const etag = await client.put(s.state, n, body);
      s.parts.set(n, etag);
      s.created = Date.now();
      res.json({ ok: true, part: n, etag });
    } catch (e) {
      const s = sessions.get(req.params.id);
      if (s && isCapacityError(e)) {
        const accountId =
          s.shards?.find((shard) => !shard.remote)?.accountId || s.accountId;
        await accountManager.block(accountId);
        await discardSession(s);
        return res
          .status(507)
          .json({
            error: "NO_SPACE_RETRY",
            message:
              "Una cuenta se quedó sin espacio. Conecta otra cuenta con capacidad e inicia de nuevo la subida.",
          });
      }
      next(e);
    }
  },
);
async function finishSharded(req: any, res: any, s: Session) {
  const shards = s.shards || [],
    expected = Math.max(1, Math.ceil(s.size / PART));
  if (s.parts.size < expected)
    return res
      .status(400)
      .json({ error: "MISSING_PARTS", have: s.parts.size, expected });
  for (const shard of shards) {
    const count = Math.max(1, Math.ceil(shard.size / PART));
    if (shard.parts.size < count)
      return res
        .status(400)
        .json({
          error: "MISSING_PARTS",
          have: shard.parts.size,
          expected: count,
          account: shard.accountName,
        });
  }
  if (s.completing)
    return res.status(409).json({ error: "UPLOAD_IN_PROGRESS" });
  s.completing = true;
  try {
    const manifest: VirtualStorageManifest = {
      version: 1,
      totalSize: s.size,
      parts: [],
    };
    for (const shard of shards) {
      if (!shard.remote) {
        const { client } = await clientFor(shard.accountId);
        shard.remote = await client.finish(
          shard.state,
          [...shard.parts].map(([PartNumber, ETag]) => ({ PartNumber, ETag })),
          shard.name,
          "application/octet-stream",
          shard.size,
          null,
        );
      }
      if (shard.remote.size && shard.remote.size !== shard.size)
        throw new Error("STORAGE_PART_SIZE_MISMATCH");
      manifest.parts.push({
        accountId: shard.accountId,
        drimeFileId: shard.remote.id,
        downloadUrl: shard.remote.downloadUrl || null,
        fileName: shard.remote.name || shard.name,
        offset: shard.offset,
        size: shard.size,
      });
    }
    const marker = encodeVirtualStorage(manifest),
      extension = s.name.includes(".")
        ? s.name.split(".").pop()!.toLowerCase()
        : null;
    let file: any;
    try {
      file = await prisma.file.create({
        data: {
          accountId: s.accountId,
          drimeFileId: `hcparts-${s.id}`,
          fileName: s.name,
          extension,
          mimeType: s.mime,
          fileType: detectType({ name: s.name, mime: s.mime }),
          size: BigInt(s.size),
          folderPath: s.path,
          thumbnailUrl: null,
          downloadUrl: marker,
          uploadedAt: new Date(),
        },
        include: {
          tags: { include: { tag: true } },
          account: { select: { id: true, name: true } },
        },
      });
    } catch (error) {
      await deleteVirtualStorage(marker, s.userId);
      throw error;
    }
    await Promise.all(
      [...new Set(shards.map((shard) => shard.accountId))].map(
        async (accountId) => {
          try {
            const { client } = await clientFor(accountId),
              quota = await client.quota();
            await accountManager.applyQuota(
              accountId,
              quota.totalSpace,
              quota.usedSpace,
            );
          } catch (error: any) {
            console.warn(
              "multipart quota refresh",
              accountId,
              error?.message || error,
            );
          }
        },
      ),
    );
    sessions.delete(s.id);
    releaseReservations(s);
    completedUploads.set(s.id, { userId: s.userId, at: Date.now() });
    return res.status(201).json(jsonBigInt(withUrl(req, file)));
  } catch (error: any) {
    s.completing = false;
    if (isCapacityError(error)) {
      const affected =
        shards.find((shard) => !shard.remote)?.accountId || s.accountId;
      await accountManager.block(affected);
      await discardSession(s);
      return res
        .status(507)
        .json({
          error: "NO_SPACE_RETRY",
          message:
            "Una cuenta se quedó sin espacio. Conecta otra cuenta con capacidad e inicia de nuevo la subida.",
        });
    }
    throw error;
  }
}
uploadsRouter.post("/:id/complete", async (req, res, next) => {
  try {
    const completed = completedUploads.get(req.params.id);
    if (completed?.userId === req.userId)
      return res.json({ id: req.params.id, status: "complete" });
    const s = own(req, res);
    if (!s) return;
    const expected = Math.max(1, Math.ceil(s.size / PART));
    if (s.parts.size < expected)
      return res
        .status(400)
        .json({ error: "MISSING_PARTS", have: s.parts.size, expected });
    if (s.mode === "sharded") return await finishSharded(req, res, s);
    if (s.completing)
      return res.status(409).json({ error: "UPLOAD_IN_PROGRESS" });
    s.completing = true;
    const { client } = await clientFor(s.accountId);
    try {
      const remote =
        s.remoteResult ||
        (await client.finish(
          s.state,
          [...s.parts].map(([PartNumber, ETag]) => ({ PartNumber, ETag })),
          s.name,
          s.mime,
          s.size,
          s.parentId,
        ));
      s.remoteResult = remote;
      return await finish(req, res, s, remote);
    } catch (e) {
      s.completing = false;
      if (isCapacityError(e)) {
        await accountManager.block(s.accountId);
        await discardSession(s);
        return res
          .status(507)
          .json({
            error: "NO_SPACE_RETRY",
            message:
              "La cuenta se llenó durante la subida; reintenta y se usará otra cuenta",
          });
      }
      throw e;
    }
  } catch (e) {
    next(e);
  }
});
uploadsRouter.delete("/:id", async (req, res) => {
  const s = own(req, res);
  if (!s) return;
  await discardSession(s);
  res.status(204).end();
});
export { joinPath };
