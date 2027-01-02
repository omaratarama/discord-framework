-- CreateTable
CREATE TABLE "RalphGuildConfig" (
    "guildId" TEXT NOT NULL,
    "adminRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "moderatorRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "helperRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "logChannelId" TEXT,
    "excludedUsers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "excludedRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "excludedChannels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "escalation" JSONB NOT NULL DEFAULT '[]',
    "setupComplete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RalphGuildConfig_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "RalphCaseCounter" (
    "guildId" TEXT NOT NULL,
    "lastCase" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RalphCaseCounter_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "RalphCase" (
    "id" SERIAL NOT NULL,
    "caseNumber" INTEGER NOT NULL,
    "guildId" TEXT NOT NULL,
    "moderatorId" TEXT NOT NULL,
    "targetId" TEXT,
    "type" TEXT NOT NULL,
    "reason" TEXT,
    "durationMs" BIGINT,
    "outcome" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RalphCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RalphCase_guildId_caseNumber_key" ON "RalphCase"("guildId", "caseNumber");

-- CreateIndex
CREATE INDEX "RalphCase_guildId_type_targetId_idx" ON "RalphCase"("guildId", "type", "targetId");

-- CreateIndex
CREATE INDEX "RalphCase_guildId_createdAt_idx" ON "RalphCase"("guildId", "createdAt");
