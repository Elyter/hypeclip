import { parseRequest, type RequestPayload, type RequestSubject } from '@hypeclip/contracts'
import { RpcException } from '@nestjs/microservices'
import { z } from 'zod'

/**
 * Valide une requête NATS reçue. Une requête hors contrat est renvoyée à l'appelant comme
 * erreur `INVALID_REQUEST`, avec le détail des champs refusés.
 */
export function parseRpcRequest<S extends RequestSubject>(
  subject: S,
  data: unknown,
): RequestPayload<S> {
  try {
    return parseRequest(subject, data)
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new RpcException({
        code: 'INVALID_REQUEST',
        issues: error.issues.map(({ message, path }) => ({ message, path: path.join('.') })),
        subject,
      })
    }

    throw error
  }
}
