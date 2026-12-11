-- CreateTable
CREATE TABLE "clip_votes" (
    "clip_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "value" SMALLINT NOT NULL,
    "voted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clip_votes_pkey" PRIMARY KEY ("clip_id","user_id"),
    -- Ajoutée à la main : Prisma ne décrit pas les contraintes CHECK.
    CONSTRAINT "clip_votes_value_check" CHECK ("value" IN (-1, 1))
);
