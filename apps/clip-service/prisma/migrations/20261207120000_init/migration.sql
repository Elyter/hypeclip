-- CreateEnum
CREATE TYPE "clip_status" AS ENUM ('pending', 'confirmed', 'failed', 'skipped');

-- CreateTable
CREATE TABLE "clips" (
    "moment_id" UUID NOT NULL,
    "channel_id" TEXT NOT NULL,
    "channel_login" TEXT NOT NULL,
    "detected_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "clip_status" NOT NULL DEFAULT 'pending',
    "clip_id" TEXT,
    "requested_at" TIMESTAMPTZ(3),
    "url" TEXT,
    "confirmed_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clips_pkey" PRIMARY KEY ("moment_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clips_clip_id_key" ON "clips"("clip_id");

-- CreateIndex
CREATE INDEX "clips_status_confirmed_at_clip_id_idx" ON "clips"("status", "confirmed_at" DESC, "clip_id" DESC);

-- CreateIndex
CREATE INDEX "clips_channel_login_status_confirmed_at_clip_id_idx" ON "clips"("channel_login", "status", "confirmed_at" DESC, "clip_id" DESC);

