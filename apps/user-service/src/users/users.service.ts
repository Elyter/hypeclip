import { type User, userSchema } from '@hypeclip/contracts'
import { Injectable } from '@nestjs/common'

import { type User as UserRow } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { type TwitchIdentity } from '../twitch/twitch-oauth.client'

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<null | User> {
    const row = await this.prisma.user.findUnique({ where: { id } })

    return row ? toUser(row) : null
  }

  /**
   * Crée le compte à la première connexion (rôle `viewer`, défaut du schéma), ou met à jour le login
   * et le nom affiché, qui peuvent changer sur Twitch. Le rôle n'est jamais touché ici (US2).
   */
  async upsertFromTwitch(identity: TwitchIdentity): Promise<User> {
    const profile = { displayName: identity.displayName, login: identity.login }
    const row = await this.prisma.user.upsert({
      create: { ...profile, twitchId: identity.id },
      update: profile,
      where: { twitchId: identity.id },
    })

    return toUser(row)
  }
}

/**
 * Ligne de la table `users` vers le contrat partagé avec les autres services. Validée ici : une ligne
 * hors contrat échoue dans user-service plutôt que chez l'appelant.
 */
export function toUser(row: UserRow): User {
  return userSchema.parse({
    createdAt: row.createdAt.toISOString(),
    displayName: row.displayName,
    id: row.id,
    login: row.login,
    role: row.role,
    twitchId: row.twitchId,
  })
}
