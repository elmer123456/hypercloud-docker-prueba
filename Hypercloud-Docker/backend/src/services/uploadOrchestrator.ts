import type { FileType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib.js";
import { accountManager } from "./accountManager.js";
import { isCapacityError, DrimeFile } from "./drimeClient.js";
import { detectType } from "../workers/syncAccount.js";
import { driverFor, Driver, PART } from "./providers/index.js";
const SIMPLE = 5 * 1024 * 1024;
function fileType(mime: string, name = ""): FileType {
  return detectType({ name, mime }) as FileType;
}
async function upload(d: Driver, data: Buffer, name: string, mime: string) {
  if (data.length < SIMPLE) return d.uploadSimple(data, name, mime, null);
  const s = await d.begin(name, mime, data.length, null);
  const parts: { PartNumber: number; ETag: string }[] = [];
  try {
    for (let i = 0, n = 1; i < data.length; i += PART, n++)
      parts.push({
        PartNumber: n,
        ETag: await d.put(s, n, data.subarray(i, i + PART)),
      });
    return await d.finish(s, parts, name, mime, data.length, null);
  } catch (e) {
    try {
      await d.abort(s);
    } catch {}
    throw e;
  }
}
export async function orchestrateUpload(
  userId: string,
  data: Buffer,
  name: string,
  mime: string,
) {
  const failed: string[] = [];
  while (true) {
    const reservationId = randomUUID();
    const account = await accountManager.selectAndReserveBestAccount(
      userId,
      BigInt(data.length),
      reservationId,
      failed,
    );
    try {
      const remote = await upload(driverFor(account), data, name, mime);
      return await persist(account.id, remote, name, mime, data.length);
    } catch (e) {
      if (!isCapacityError(e)) throw e;
      await accountManager.block(account.id);
      failed.push(account.id);
    } finally {
      accountManager.release(reservationId);
    }
  }
}
async function persist(
  accountId: string,
  r: DrimeFile,
  name: string,
  mime: string,
  size: number,
) {
  return prisma.file.upsert({
    where: { accountId_drimeFileId: { accountId, drimeFileId: r.id } },
    create: {
      accountId,
      drimeFileId: r.id,
      fileName: r.name || name,
      mimeType: r.mimeType || mime,
      fileType: fileType(r.mimeType || mime, r.name || name),
      extension: (r.name || name).includes(".")
        ? (r.name || name).split(".").pop()
        : null,
      size: BigInt(r.size || size),
      folderPath: "/",
      thumbnailUrl: r.thumbnailUrl,
      downloadUrl: r.downloadUrl,
      uploadedAt: new Date(r.createdAt || Date.now()),
    },
    update: {
      fileName: r.name || name,
      size: BigInt(r.size || size),
      thumbnailUrl: r.thumbnailUrl,
      downloadUrl: r.downloadUrl,
    },
    include: {
      tags: { include: { tag: true } },
      account: { select: { id: true, name: true } },
    },
  });
}
