import { type User } from '@hypeclip/contracts'
import { Injectable } from '@nestjs/common'

import { type User as UserRow } from '../generated/prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<null | User> {
    const row = await this.prisma.user.findUnique({ where: { id } })

    return row ? toUser(row) : null
  }
}

/** Ligne de la table `users` vers le contrat partagé avec les autres services. */
export function toUser(row: UserRow): User {
  return {
    createdAt: row.createdAt.toISOString(),
    displayName: row.displayName,
    id: row.id,
    login: row.login,
    role: row.role,
    twitchId: row.twitchId,
  }
}
