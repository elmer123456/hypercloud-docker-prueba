ALTER TABLE "User"
  ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pinRecoverySecret" TEXT,
  ADD COLUMN "pinRecoveryPendingSecret" TEXT,
  ADD COLUMN "pinRecoveryPendingUntil" TIMESTAMP(3),
  ADD COLUMN "pinRecoveryEnabledAt" TIMESTAMP(3),
  ADD COLUMN "pinRecoveryLastStep" BIGINT;