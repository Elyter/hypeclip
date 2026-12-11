import { Injectable } from '@nestjs/common'

import { type Prisma } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { decideRefresh, REFRESH_TOKEN_TTL_MS } from './refresh-token'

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

/**
 * Espace des verrous consultatifs de user-service (« hc » en ASCII), pour ne pas croiser ceux d'un
 * autre outil sur la même base. Le second entier est l'empreinte de la famille.
 */
const FAMILY_LOCK_NAMESPACE = 0x68_63

/**
 * Issue d'un renouvellement :
 *
 * - `rotate` ou `grace` : `issued` est le token émis ;
 * - `reuse` : `presented`, le token réutilisé, dont la famille vient d'être révoquée ;
 * - `invalid` : token inconnu, expiré ou révoqué.
 */
export type Renewal =
  | { decision: 'grace' | 'rotate'; issued: StoredRefreshToken }
  | { decision: 'invalid' }
  | { decision: 'reuse'; presented: StoredRefreshToken }

type Tx = Prisma.TransactionClient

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

  /**
   * Renouvelle le token d'empreinte `tokenHash` ; le token émis aura l'empreinte `nextTokenHash`.
   *
   * Tout se passe dans une transaction, sous le verrou de la famille : rotation, grâce et
   * déconnexion d'une même famille passent l'une après l'autre, et chacune relit l'état laissé par
   * la précédente. Une grâce ne peut donc plus émettre de token après une déconnexion, ni après la
   * rotation du remplaçant.
   *
   * À la rotation, les autres tokens actifs de la famille (orphelins d'une grâce) sont écartés :
   * marqués utilisés, sans remplaçant. Ils ne renouvellent plus, et les présenter de nouveau est une
   * réutilisation qui révoque la famille.
   */
  renew(tokenHash: string, nextTokenHash: string): Promise<Renewal> {
    return this.prisma.$transaction(async (tx): Promise<Renewal> => {
      const token = await this.lockFamilyOf(tx, tokenHash)
      const successor = token?.replacedById
        ? await tx.refreshToken.findUnique({ select: SELECT, where: { id: token.replacedById } })
        : null
      const now = new Date()
      const decision = decideRefresh(token, successor, now)

      if (!token || decision === 'invalid') {
        return { decision: 'invalid' }
      }

      if (decision === 'reuse') {
        await revokeFamily(tx, token.familyId, now)

        return { decision, presented: token }
      }

      const issued = await tx.refreshToken.create({
        data: {
          expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
          familyId: token.familyId,
          tokenHash: nextTokenHash,
          userId: token.userId,
        },
        select: SELECT,
      })

      if (decision === 'rotate') {
        await tx.refreshToken.update({
          data: { replacedById: issued.id, usedAt: now },
          where: { id: token.id },
        })
        await tx.refreshToken.updateMany({
          data: { usedAt: now },
          where: {
            familyId: token.familyId,
            id: { not: issued.id },
            revokedAt: null,
            usedAt: null,
          },
        })
      }

      return { decision, issued }
    })
  }

  /**
   * Révoque la famille du token d'empreinte `tokenHash`, même si ce token est déjà utilisé ou
   * révoqué : il suffit qu'il soit connu. Sous le verrou de la famille, pour qu'un renouvellement
   * concurrent ne recrée pas de token actif après la révocation. Renvoie le nombre de tokens révoqués.
   */
  revokeFamilyOf(tokenHash: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const token = await this.lockFamilyOf(tx, tokenHash)

      return token ? revokeFamily(tx, token.familyId, new Date()) : 0
    })
  }

  /**
   * Prend le verrou de la famille du token jusqu'à la fin de la transaction, puis relit le token. La
   * famille d'un token ne change jamais : la lire avant le verrou ne pose pas de problème.
   */
  private async lockFamilyOf(tx: Tx, tokenHash: string): Promise<null | StoredRefreshToken> {
    const found = await tx.refreshToken.findUnique({ select: SELECT, where: { tokenHash } })

    if (!found) {
      return null
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FAMILY_LOCK_NAMESPACE}::int, hashtext(${found.familyId}))`

    return tx.refreshToken.findUnique({ select: SELECT, where: { tokenHash } })
  }
}

/** Révoque toutes les lignes encore non révoquées d'une famille. Renvoie leur nombre. */
async function revokeFamily(tx: Tx, familyId: string, now: Date): Promise<number> {
  const { count } = await tx.refreshToken.updateMany({
    data: { revokedAt: now },
    where: { familyId, revokedAt: null },
  })

  return count
}
