CREATE TYPE "ProjectStatus" AS ENUM ('IDEA', 'ACTIVE', 'PAUSED', 'LIVE', 'ARCHIVED');
CREATE TYPE "ProjectUpdateType" AS ENUM ('IDEA', 'IMPROVEMENT', 'BUG', 'DEPLOYMENT', 'NOTE');

CREATE TABLE "VaultSettings" (
  "userId" UUID NOT NULL,
  "salt" TEXT NOT NULL,
  "checkCiphertext" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaultSettings_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "VaultSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE
);

CREATE TABLE "Project" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "summary" VARCHAR(800) NOT NULL DEFAULT '',
  "status" "ProjectStatus" NOT NULL DEFAULT 'IDEA',
  "repositoryUrl" VARCHAR(500),
  "deployUrl" VARCHAR(500),
  "currentFocus" VARCHAR(500) NOT NULL DEFAULT '',
  "nextAction" VARCHAR(500) NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Project_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE
);

CREATE TABLE "ProjectUpdate" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "projectId" UUID NOT NULL,
  "type" "ProjectUpdateType" NOT NULL DEFAULT 'NOTE',
  "title" VARCHAR(160) NOT NULL,
  "body" VARCHAR(4000) NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectUpdate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectUpdate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE
);

CREATE TABLE "VaultEntry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "serviceName" VARCHAR(100) NOT NULL,
  "purpose" VARCHAR(300) NOT NULL,
  "loginUrl" VARCHAR(500),
  "category" VARCHAR(30) NOT NULL DEFAULT 'other',
  "projectId" UUID,
  "encryptedPayload" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaultEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VaultEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
  CONSTRAINT "VaultEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL
);

CREATE INDEX "Project_userId_status_updatedAt_idx" ON "Project"("userId", "status", "updatedAt");
CREATE INDEX "ProjectUpdate_projectId_createdAt_idx" ON "ProjectUpdate"("projectId", "createdAt");
CREATE INDEX "VaultEntry_userId_updatedAt_idx" ON "VaultEntry"("userId", "updatedAt");
CREATE INDEX "VaultEntry_userId_category_idx" ON "VaultEntry"("userId", "category");
CREATE INDEX "VaultEntry_projectId_idx" ON "VaultEntry"("projectId");
