import { Injectable } from '@nestjs/common'

import { PrismaService } from '../prisma/prisma.service'

/** Un refresh token tel que le stockage le rend : jamais son empreinte. */
export interface StoredRefreshToken {
  expiresAt: Date
  familyId: string
  id: string
  replacedById: null | string
  revokedAt: Date | null
  usedAt: Date | null
  userId: string
}

const SELECT = {
  expiresAt: true,
  familyId: true,
  id: true,
  replacedById: true,
  revokedAt: true,
  usedAt: true,
  userId: true,
} as const

/** Table `refresh_tokens` du schéma identity. */
@Injectable()
export class RefreshTokenStore {
  constructor(private readonly prisma: PrismaService) {}

  create(data: {
    expiresAt: Date
    familyId: string
    tokenHash: string
    userId: string
  }): Promise<StoredRefreshToken> {
    return this.prisma.refreshToken.create({ data, select: SELECT })
  }

  findByHash(tokenHash: string): Promise<null | StoredRefreshToken> {
    return this.prisma.refreshToken.findUnique({ select: SELECT, where: { tokenHash } })
  }

  findById(id: string): Promise<null | StoredRefreshToken> {
    return this.prisma.refreshToken.findUnique({ select: SELECT, where: { id } })
  }

  /** Révoque toutes les lignes encore non révoquées d'une famille. Renvoie leur nombre. */
  async revokeFamily(familyId: string, now: Date): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      data: { revokedAt: now },
      where: { familyId, revokedAt: null },
    })

    return count
  }

  /**
   * Remplace `old` par un nouveau token, dans une transaction :
   *
   * 1. réclame `old` par une mise à jour conditionnelle (encore actif) : de deux rotations
   *    simultanées, Postgres fait attendre la seconde, qui ne trouve alors plus de ligne à réclamer ;
   * 2. crée le remplaçant dans la même famille et le relie à `old` (`replacedById`) ;
   * 3. écarte les autres tokens actifs de la famille (orphelins d'un délai de grâce) : après une
   *    rotation, la famille n'a plus qu'un token actif.
   *
   * Renvoie `null`, sans rien écrire, si `old` a été réclamé par un autre renouvellement.
   */
  rotate(
    old: StoredRefreshToken,
    next: { expiresAt: Date; tokenHash: string },
    now: Date,
  ): Promise<null | StoredRefreshToken> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.refreshToken.updateMany({
        data: { usedAt: now },
        where: { expiresAt: { gt: now }, id: old.id, revokedAt: null, usedAt: null },
      })

      if (claimed.count === 0) {
        return null
      }

      const created = await tx.refreshToken.create({
        data: {
          expiresAt: next.expiresAt,
          familyId: old.familyId,
          tokenHash: next.tokenHash,
          userId: old.userId,
        },
        select: SELECT,
      })

      await tx.refreshToken.update({ data: { replacedById: created.id }, where: { id: old.id } })
      await tx.refreshToken.updateMany({
        data: { revokedAt: now },
        where: { familyId: old.familyId, id: { not: created.id }, revokedAt: null, usedAt: null },
      })

      return created
    })
  }
}
