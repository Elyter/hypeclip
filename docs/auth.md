# Authentification : `user-service` et `@hypeclip/auth`

`user-service` gère les comptes et émet les JWT ; la gateway les vérifie avec la clé publique, grâce aux guards de `@hypeclip/auth`. La connexion avec Twitch (US1) et le changement de rôle (US2) s'appuient sur ce socle.

## `user-service`

Une application NestJS hybride :

- **Microservice NATS** : les autres services (la gateway surtout) l'interrogent par requête/réponse, sur les sujets décrits dans `@hypeclip/contracts` (voir [Sujets NATS](#sujets-nats)).
- **HTTP** : seulement `/health`, pour le healthcheck de Compose. Le port n'est pas publié sur la machine.

Les réplicas s'abonnent dans le même groupe de file NATS (`user-service`) : chaque requête est traitée par un seul d'entre eux. En démo, `docker-compose.demo.yml` en lance deux. À l'arrêt (`SIGTERM`), un réplica se désabonne, termine les requêtes en cours puis ferme ses connexions.

| Variable            | Exemple                                                                         |
| ------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`      | `postgresql://identity_svc:identity-dev@postgres:5432/hypeclip?schema=identity` |
| `JWT_PRIVATE_KEY`   | clé privée RS256, générée par `pnpm jwt:keys`                                   |
| `NATS_URL`          | `nats://nats:4222` (par défaut `nats://127.0.0.1:4222`)                         |
| `USER_SERVICE_PORT` | `3010`                                                                          |

Le service refuse de démarrer si `DATABASE_URL` ou la clé privée manque, ou si la clé n'est pas une clé privée RSA d'au moins 2048 bits.

## Schéma `identity`

Le schéma Postgres `identity` appartient à `user-service` : il s'y connecte avec le rôle `identity_svc`, et aucun autre rôle n'y a accès (`permission denied for schema identity`). L'ORM est Prisma 7 ([ADR 0001](adr/0001-orm.md)).

| Table   | Contenu                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------- |
| `users` | Un compte : `id` (UUID v7), `twitch_id` (unique), `login`, `display_name`, `role`, `created_at`, `updated_at` |

Le rôle est l'enum Postgres `identity.role` : `admin`, `streamer` ou `viewer` (par défaut, à la création du compte). Un utilisateur a un seul rôle.

Le schéma Prisma est dans `apps/user-service/prisma/schema.prisma`, les migrations dans `prisma/migrations/`. Le client est généré dans `src/generated/prisma` (non commité) par `prisma generate`, que `pnpm install` lance (`postinstall`).

### Migrations

En Docker (profils `dev` et `demo`), le service ponctuel `user-service-migrate` applique les migrations (`prisma migrate deploy`) puis s'arrête ; `user-service` ne démarre qu'après sa réussite. Les migrations tournent donc une seule fois, quel que soit le nombre de réplicas.

Pour modifier le schéma, avec l'infrastructure lancée (`pnpm stack`) :

```sh
cd apps/user-service
export DATABASE_URL="postgresql://identity_svc:identity-dev@localhost:5432/hypeclip?schema=identity"
export SHADOW_DATABASE_URL="postgresql://identity_svc:identity-dev@localhost:5432/identity_shadow?schema=identity"
# modifier prisma/schema.prisma, puis :
pnpm exec prisma migrate dev --name <nom>
```

`migrate dev` a besoin d'une base vide pour calculer la migration : `identity_shadow`, créée par le script d'init de Postgres et possédée par `identity_svc`, qui ne peut pas créer de base lui-même. Elle ne sert qu'en local. Un Postgres initialisé avant son ajout ne l'a pas : `docker compose --profile '*' down -v` pour rejouer l'init.

## JWT

Les access tokens sont signés en **RS256** par `user-service`, seul détenteur de la clé privée. La gateway ne reçoit que la clé publique : elle peut vérifier un token, pas en fabriquer.

| Champ  | Valeur                                             |
| ------ | -------------------------------------------------- |
| `alg`  | `RS256`, le seul accepté à la vérification         |
| `kid`  | empreinte RFC 7638 de la clé publique              |
| `sub`  | identifiant du compte (UUID)                       |
| `role` | `admin`, `streamer` ou `viewer`                    |
| `iss`  | `hypeclip-user-service`                            |
| `aud`  | `hypeclip`                                         |
| `exp`  | 15 minutes après l'émission (renouvellement : US1) |

La vérification choisit la clé publique d'après le `kid` du token, puis refuse un token sans `kid` ou d'une clé inconnue, expiré, mal signé, d'un autre émetteur ou d'une autre audience, non signé (`alg: none`), signé en HS256 avec la clé publique comme secret, ou dont les claims ne respectent pas le schéma.

### Clés

Les clés ne sont jamais dans le dépôt. Elles sont dans `.env`, en PEM encodé en base64 sur une ligne :

```sh
pnpm jwt:keys           # crée JWT_PRIVATE_KEY et JWT_PUBLIC_KEY dans .env
pnpm jwt:keys --force   # les remplace : tous les tokens émis deviennent invalides
```

`pnpm stack:dev` et `pnpm stack:demo` les créent s'il en manque. `docker-compose.yml` ne transmet `JWT_PRIVATE_KEY` qu'à `user-service` et `JWT_PUBLIC_KEY` qu'à la gateway. Le script passe `.env` en lecture seule pour son propriétaire (0600).

Les variables acceptent aussi le PEM lui-même, avec ses retours à la ligne ou des `\n` (pratique pour un gestionnaire de secrets en déploiement). En déploiement, générer une paire propre à l'environnement, jamais celle du poste de développement.

### Rotation

Le `kid` permet de changer de clé sans déconnecter personne, car la gateway peut accepter plusieurs clés publiques (`JWT_PUBLIC_KEY=<nouvelle>,<ancienne>`) :

1. Gateway : ajouter la nouvelle clé publique devant l'ancienne, puis redémarrer.
2. `user-service` : remplacer `JWT_PRIVATE_KEY` par la nouvelle clé privée, puis redémarrer. Les nouveaux tokens portent le nouveau `kid`.
3. Après 15 minutes (durée de vie d'un access token), retirer l'ancienne clé publique de la gateway.

En local, `pnpm jwt:keys --force` remplace simplement la paire.

## `@hypeclip/auth`

Le package partagé entre `user-service` (signature) et la gateway (vérification) :

| Export                                 | Rôle                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `AuthModule.forRoot({ publicKeys })`   | Fournit les deux guards, configurés avec les clés publiques                                          |
| `JwtAuthGuard`                         | Vérifie `Authorization: Bearer <jwt>` (casse libre), place les claims dans `request.user`, sinon 401 |
| `RolesGuard` et `@Roles(...)`          | Compare le rôle du token aux rôles de la route, sinon 403. Sans `@Roles()`, tout connecté passe      |
| `@Public()`                            | Route sans token, quand `JwtAuthGuard` est appliqué globalement                                      |
| `@CurrentUser()`                       | Injecte les claims du token (`{ sub, role }`) dans un paramètre de handler                           |
| `readPemFromEnv`, `readPemsFromEnv`    | Lisent une clé, ou une liste séparée par des virgules, dans une variable d'environnement             |
| `loadPublicKey`, `loadPrivateKey`      | Valident une clé RSA d'au moins 2048 bits                                                            |
| `keyId`                                | Empreinte RFC 7638 d'une clé, le `kid` des tokens                                                    |
| `signAccessToken`, `verifyAccessToken` | Signature et vérification bas niveau                                                                 |

Dans la gateway :

```ts
import {
  AuthModule,
  JwtAuthGuard,
  loadPublicKey,
  readPemsFromEnv,
  Roles,
  RolesGuard,
} from '@hypeclip/auth'

@Module({
  imports: [
    AuthModule.forRoot({ publicKeys: readPemsFromEnv('JWT_PUBLIC_KEY').map(loadPublicKey) }),
  ],
})
export class AppModule {}

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  @Patch(':id/role')
  @Roles('admin')
  setRole() {}
}
```

`loadPublicKey` refuse une clé privée : elle ne peut pas atterrir dans la configuration de la gateway par erreur.

**Les guards sont réservés à HTTP.** Dans un autre contexte (WebSocket, microservice), ils refusent la requête sans lire de token, sauf sur une route `@Public()`, et `@CurrentUser()` vaut `undefined`. L'authentification du temps réel (token lu au handshake) reste à écrire avec la gateway WebSocket.

**À trancher avec US2** : le rôle est lu dans le token. Un changement de rôle ne s'appliquerait donc qu'au token suivant (15 minutes au plus), alors que US2 demande qu'il s'applique dès la requête suivante. Pistes : relire le rôle auprès de `user-service` pour les routes sensibles, ou révoquer les tokens du compte au changement de rôle.

## Sujets NATS

Requêtes traitées par `user-service`, avec leurs schémas dans `@hypeclip/contracts` (`requestContracts`). Une requête hors contrat reçoit une erreur `{ code: 'INVALID_REQUEST', subject, issues }`.

| Sujet      | Requête      | Réponse                                      |
| ---------- | ------------ | -------------------------------------------- |
| `user.get` | `{ userId }` | `{ user }`, `null` si le compte n'existe pas |

US1 et US2 ajouteront les leurs (connexion, renouvellement, changement de rôle). Côté gateway :

```ts
const { user } = await firstValueFrom(client.send(requestSubjects.userGet, { userId }))
```

## Développer et tester

```sh
pnpm stack                                    # Postgres, Redis, NATS, Mailpit
pnpm jwt:keys                                 # une fois
cd apps/user-service
export DATABASE_URL="postgresql://identity_svc:identity-dev@localhost:5432/hypeclip?schema=identity"
export JWT_PRIVATE_KEY="$(grep '^JWT_PRIVATE_KEY=' ../../.env | cut -d= -f2-)"
pnpm exec prisma migrate deploy
pnpm dev
```

```sh
pnpm test --project back                                # tests unitaires, sans réseau ni base
pnpm --filter @hypeclip/user-service test:integration   # deux réplicas sur un vrai NATS (docker compose up -d --wait nats)
```

Le test d'intégration lance deux réplicas dans le même groupe de file et vérifie que chaque requête est traitée une seule fois.
