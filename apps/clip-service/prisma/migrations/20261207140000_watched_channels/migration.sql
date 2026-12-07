-- CreateTable
CREATE TABLE "watched_channels" (
    "channel_id" TEXT NOT NULL,
    "channel_login" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "watched_channels_pkey" PRIMARY KEY ("channel_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "watched_channels_channel_login_key" ON "watched_channels"("channel_login");

