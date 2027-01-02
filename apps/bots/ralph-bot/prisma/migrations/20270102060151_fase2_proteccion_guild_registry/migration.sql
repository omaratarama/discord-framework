-- AlterTable
ALTER TABLE "RalphGuildConfig" ADD COLUMN     "protection" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "Guild" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "ownerId" TEXT,
    "memberCount" INTEGER,
    "createdAtDiscord" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "botJoinedAt" TIMESTAMP(3),
    "botLeftAt" TIMESTAMP(3),
    "isPresent" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Guild_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RalphAlertCounter" (
    "guildId" TEXT NOT NULL,
    "lastAlert" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RalphAlertCounter_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "RalphAlert" (
    "id" SERIAL NOT NULL,
    "alertNumber" INTEGER NOT NULL,
    "guildId" TEXT NOT NULL,
    "detector" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT,
    "messageId" TEXT,
    "severity" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "evidence" JSONB,
    "actionTaken" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "caseNumber" INTEGER,
    "processedById" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RalphAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RalphEmergency" (
    "guildId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "activatedById" TEXT,
    "activatedAt" TIMESTAMP(3),
    "deactivatedAt" TIMESTAMP(3),
    "snapshot" JSONB,
    "measures" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RalphEmergency_pkey" PRIMARY KEY ("guildId")
);

-- CreateIndex
CREATE INDEX "Guild_isPresent_idx" ON "Guild"("isPresent");

-- CreateIndex
CREATE INDEX "RalphAlert_guildId_status_idx" ON "RalphAlert"("guildId", "status");

-- CreateIndex
CREATE INDEX "RalphAlert_guildId_userId_idx" ON "RalphAlert"("guildId", "userId");

-- CreateIndex
CREATE INDEX "RalphAlert_guildId_messageId_idx" ON "RalphAlert"("guildId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "RalphAlert_guildId_alertNumber_key" ON "RalphAlert"("guildId", "alertNumber");
