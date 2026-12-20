ALTER TABLE "User"
  ADD COLUMN "activatedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "isSuspended" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "loginMfaMode" VARCHAR(10) NOT NULL DEFAULT 'none',
  ADD COLUMN "loginMfaFrequency" VARCHAR(20) NOT NULL DEFAULT 'every_login',
  ADD COLUMN "loginTotpSecretEncrypted" TEXT,
  ADD COLUMN "loginTotpPendingSecret" TEXT,
  ADD COLUMN "loginTotpPendingUntil" TIMESTAMP(3),
  ADD COLUMN "loginTotpLastStep" BIGINT;

ALTER TABLE "DrimeAccount"
  ADD COLUMN "lastKeepaliveAttemptAt" TIMESTAMP(3);

CREATE TABLE "AdminUser" (
  "id" UUID NOT NULL,
  "username" VARCHAR(80) NOT NULL,
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "totpSecretEncrypted" TEXT NOT NULL,
  "totpLastStep" BIGINT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastLoginAt" TIMESTAMP(3),
  CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AdminUser_username_key" ON "AdminUser"("username");
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

CREATE TABLE "AdminLoginChallenge" (
  "id" UUID NOT NULL,
  "adminUserId" UUID NOT NULL,
  "codeHash" TEXT NOT NULL,
  "totpStep" BIGINT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminLoginChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminLoginChallenge_adminUserId_fkey"
    FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AdminLoginChallenge_adminUserId_expiresAt_idx" ON "AdminLoginChallenge"("adminUserId", "expiresAt");

CREATE TABLE "AdminSetupChallenge" (
  "id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminSetupChallenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdminSetupChallenge_email_expiresAt_idx" ON "AdminSetupChallenge"("email", "expiresAt");

CREATE TABLE "ActivationCode" (
  "id" UUID NOT NULL,
  "codeHash" TEXT NOT NULL,
  "codeLabel" VARCHAR(24) NOT NULL,
  "maxUses" INTEGER NOT NULL DEFAULT 1,
  "useCount" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "note" VARCHAR(300),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ActivationCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ActivationCode_codeHash_key" ON "ActivationCode"("codeHash");
CREATE INDEX "ActivationCode_revokedAt_expiresAt_idx" ON "ActivationCode"("revokedAt", "expiresAt");

CREATE TABLE "ActivationCodeRedemption" (
  "id" UUID NOT NULL,
  "codeId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "redeemedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ActivationCodeRedemption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ActivationCodeRedemption_codeId_fkey"
    FOREIGN KEY ("codeId") REFERENCES "ActivationCode"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivationCodeRedemption_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ActivationCodeRedemption_userId_key" ON "ActivationCodeRedemption"("userId");
CREATE INDEX "ActivationCodeRedemption_codeId_redeemedAt_idx" ON "ActivationCodeRedemption"("codeId", "redeemedAt");

CREATE TABLE "TrustedLoginDevice" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "deviceHash" TEXT NOT NULL,
  "trustedUntil" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TrustedLoginDevice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TrustedLoginDevice_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TrustedLoginDevice_userId_deviceHash_key" ON "TrustedLoginDevice"("userId", "deviceHash");
CREATE INDEX "TrustedLoginDevice_userId_trustedUntil_idx" ON "TrustedLoginDevice"("userId", "trustedUntil");

CREATE TABLE "LoginMfaChallenge" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "deviceHash" TEXT NOT NULL,
  "codeHash" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoginMfaChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LoginMfaChallenge_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "LoginMfaChallenge_userId_expiresAt_idx" ON "LoginMfaChallenge"("userId", "expiresAt");