CREATE TYPE "VibeXProvider" AS ENUM ('NOTION', 'GITHUB');

CREATE TABLE "VibeXSession" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "provider" "VibeXProvider" NOT NULL,
  "slot" INTEGER NOT NULL,
  "label" VARCHAR(100) NOT NULL,
  "targetUrl" VARCHAR(500) NOT NULL,
  "projectId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VibeXSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VibeXSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
  CONSTRAINT "VibeXSession_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL,
  CONSTRAINT "VibeXSession_userId_provider_slot_key" UNIQUE ("userId", "provider", "slot"),
  CONSTRAINT "VibeXSession_slot_check" CHECK ("slot" IN (1, 2))
);
CREATE INDEX "VibeXSession_userId_provider_idx" ON "VibeXSession"("userId", "provider");

CREATE TABLE "AuthenticatorToken" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "serviceName" VARCHAR(100) NOT NULL,
  "accountLabel" VARCHAR(150) NOT NULL,
  "encryptedPayload" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthenticatorToken_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuthenticatorToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE
);
CREATE INDEX "AuthenticatorToken_userId_updatedAt_idx" ON "AuthenticatorToken"("userId", "updatedAt");
