# Authentification : `user-service` et `@hypeclip/auth`

`user-service` gère les comptes, la connexion avec Twitch (US1) et les sessions, et émet les JWT ; la gateway les vérifie avec la clé publique, grâce aux guards de `@hypeclip/auth`. Le changement de rôle (US2) s'appuiera sur ce socle.

## `user-service`

Une application NestJS hybride :

- **Microservice NATS** : les autres services (la gateway surtout) l'interrogent par requête/réponse, sur les sujets décrits dans `@hypeclip/contracts` (voir [Sujets NATS](#sujets-nats)).
- **HTTP** : seulement `/health`, pour le healthcheck de Compose. Le port n'est pas publié sur la machine.

Les réplicas s'abonnent dans le même groupe de file NATS (`user-service`) : chaque requête est traitée par un seul d'entre eux. En démo, `docker-compose.demo.yml` en lance deux. À l'arrêt (`SIGTERM`), un réplica se désabonne, termine les requêtes en cours puis ferme ses connexions.

| Variable               | Exemple                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`         | `postgresql://identity_svc:identity-dev@postgres:5432/hypeclip?schema=identity` |
| `JWT_PRIVATE_KEY`      | clé privée RS256, générée par `pnpm jwt:keys`                                   |
| `NATS_URL`             | `nats://nats:4222` (par défaut `nats://127.0.0.1:4222`)                         |
| `USER_SERVICE_PORT`    | `3010`                                                                          |
| `TWITCH_CLIENT_ID`     | identifiant de l'app Twitch                                                     |
| `TWITCH_CLIENT_SECRET` | secret de l'app Twitch : aucun autre service ne le reçoit                       |
| `TWITCH_REDIRECT_URI`  | `http://localhost:3000/auth/twitch/callback` (le callback de la gateway)        |

Le service refuse de démarrer si `DATABASE_URL`, la clé privée ou l'une des variables Twitch manque, si la clé n'est pas une clé privée RSA d'au moins 2048 bits, ou si `TWITCH_REDIRECT_URI` n'est pas une URL http(s).

## Schéma `identity`

Le schéma Postgres `identity` appartient à `user-service` : il s'y connecte avec le rôle `identity_svc`, et aucun autre rôle n'y a accès (`permission denied for schema identity`). L'ORM est Prisma 7 ([ADR 0001](adr/0001-orm.md)).

| Table            | Contenu                                                                                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | Un compte : `id` (UUID v7), `twitch_id` (unique), `login`, `display_name`, `role`, `created_at`, `updated_at`                                                                                   |
| `refresh_tokens` | Un refresh token : `id`, `user_id`, `family_id`, `token_hash` (SHA-256, unique), `expires_at`, `used_at`, `revoked_at`, `replaced_by_id`, `created_at` (voir [Refresh tokens](#refresh-tokens)) |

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

| Champ  | Valeur                                                                         |
| ------ | ------------------------------------------------------------------------------ |
| `alg`  | `RS256`, le seul accepté à la vérification                                     |
| `kid`  | empreinte RFC 7638 de la clé publique                                          |
| `sub`  | identifiant du compte (UUID)                                                   |
| `role` | `admin`, `streamer` ou `viewer`                                                |
| `iss`  | `hypeclip-user-service`                                                        |
| `aud`  | `hypeclip`                                                                     |
| `exp`  | 15 minutes après l'émission, renouvelé par le [refresh token](#refresh-tokens) |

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

## Connexion avec Twitch

Le flux OAuth « authorization code » de Twitch, sans scope : Hypeclip lit seulement l'identifiant, le login et le nom affiché du compte.

```
front                gateway                         user-service                 Twitch
  │ clic bouton          │                                 │                           │
  │──GET /auth/twitch───▶│ state aléatoire → cookie        │                           │
  │◀──302 id.twitch.tv───│                                 │                           │
  │──────────────── autorisation sur Twitch ─────────────────────────────────────────▶│
  │◀──────────────── 302 /auth/twitch/callback?code&state ────────────────────────────│
  │──GET callback───────▶│ state == cookie ?               │                           │
  │                      │──NATS auth.login { code }──────▶│──POST oauth2/token───────▶│
  │                      │                                 │──GET helix/users─────────▶│
  │                      │                                 │ crée ou met à jour le compte
  │                      │◀─{ session }────────────────────│                           │
  │◀──302 FRONT_URL──────│ Set-Cookie refresh (httpOnly)   │                           │
  │──POST /auth/refresh─▶│──NATS auth.refresh─────────────▶│ rotation                  │
  │◀─{ accessToken, … }──│ Set-Cookie nouveau refresh      │                           │
```

- **Le secret Twitch ne quitte pas `user-service`.** La gateway ne fait que relayer le `code` ; c'est `user-service` qui l'échange, puis lit le compte auprès de Twitch. Il ne croit donc que Twitch, jamais la gateway, sur l'identité de l'utilisateur.
- **Le compte** est créé à la première connexion avec le rôle `viewer`. Aux connexions suivantes, `login` et `display_name` sont mis à jour (ils changent sur Twitch) ; le rôle n'est jamais touché.
- **Le token Twitch** de l'utilisateur est révoqué aussitôt : Hypeclip n'agit pas en son nom sur Twitch.
- **Aucun token dans une URL** : après le callback, le front obtient son access token par `POST /auth/refresh`.
- Chaque appel à Twitch a 4 s pour répondre ; la gateway laisse 10 s à `auth.login`. Un code refusé par Twitch (expiré, déjà utilisé) donne `session: null` ; une panne de Twitch, une erreur RPC. Dans les deux cas, la gateway renvoie au front avec `?login=error` et journalise un `warn`.

L'app Twitch est celle du projet ([console Twitch](https://dev.twitch.tv/console/apps)) : y déclarer `TWITCH_REDIRECT_URI` telle quelle dans « OAuth Redirect URLs ».

## Refresh tokens

Un refresh token est opaque : 32 octets aléatoires en base64url (43 caractères). Il voyage dans un cookie `httpOnly` posé par la gateway et dure **30 jours**, renouvelés à chaque rotation. En base, seule son empreinte SHA-256 est stockée.

- **Usage unique.** Chaque renouvellement marque le token utilisé (`used_at`) et en émet un nouveau, relié par `replaced_by_id`.
- **Famille.** Les tokens issus d'une même connexion partagent un `family_id`. La déconnexion révoque toute la famille dès que le token présenté est connu, même s'il est déjà utilisé, écarté ou révoqué : se déconnecter avec un vieux cookie coupe aussi celui qui détient le dernier token. Les autres connexions du compte (un autre appareil) ne sont pas touchées.
- **Délai de grâce de 30 s.** Un token remplacé il y a moins de 30 s, dont le remplaçant n'a pas encore servi, reçoit un nouveau token au lieu d'être refusé. C'est le cas d'un F5 pendant un renouvellement (le navigateur abandonne la réponse et garde l'ancien cookie), de deux onglets, ou d'une gateway qui abandonne avant la réponse. À la rotation suivante, les autres tokens encore actifs de la famille (ceux que le navigateur n'a pas gardés) sont écartés : marqués utilisés, sans remplaçant. Ils ne sont pas révoqués : en présenter un de nouveau compte comme une réutilisation.
- **Réutilisation.** Un token déjà utilisé qui revient hors de ce délai est probablement volé : toute la famille est révoquée, le voleur comme l'utilisateur doivent se reconnecter. Un avertissement est journalisé, avec l'identifiant du compte et de la famille (jamais le token).
- **Rôle actuel.** Chaque renouvellement relit le compte : l'access token suivant porte le rôle en base.

Rotation, grâce et déconnexion d'une même famille sont sérialisées par Postgres : chacune se fait dans une transaction qui prend d'abord un verrou consultatif sur la famille (`pg_advisory_xact_lock`), puis relit le token et décide. Deux renouvellements simultanés du même token font donc une rotation, puis une grâce. Une grâce n'émet plus rien après une déconnexion ou après la rotation du remplaçant, et une déconnexion révoque aussi le token qu'un renouvellement concurrent vient d'émettre.

Des renouvellements simultanés du même token (plusieurs onglets rouverts ensemble) laissent un token actif par requête jusqu'à la rotation suivante, qui écarte tous les autres. Les refuser déconnecterait l'utilisateur : la gateway efface le cookie dès qu'un renouvellement échoue.

Limites connues :

- Une réponse de renouvellement perdue, suivie d'un nouvel essai plus de 30 s après, compte comme une réutilisation : l'utilisateur doit se reconnecter.
- Pendant les 30 s de grâce, un voleur qui présenterait le token tout juste remplacé obtiendrait une session (le prix du délai de grâce, comme chez Auth0 ou Okta).
- Les lignes expirées ne sont pas supprimées ; un nettoyage par `job-runner` viendra si la table grossit.
- L'access token n'est pas révoquable : après la déconnexion, il reste valide jusqu'à son expiration (15 min au plus). Le front l'oublie aussitôt, mais une copie (un autre onglet, un outil) marcherait encore jusque-là.

### Même site pour le front et la gateway

Le cookie est `SameSite=Lax`, sans jeton CSRF en plus : un `POST` venu d'un autre site part sans cookie. Le front et la gateway doivent donc être sur le **même site** (même domaine enregistrable) : `localhost` en local, `hypeclip.example` et `api.hypeclip.example` en ligne. Sur deux sites différents, il faudrait un reverse proxy qui les serve sous une même origine.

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

| Sujet          | Requête            | Réponse                                                                     |
| -------------- | ------------------ | --------------------------------------------------------------------------- |
| `user.get`     | `{ userId }`       | `{ user }`, `null` si le compte n'existe pas                                |
| `auth.login`   | `{ code }`         | `{ session }`, `null` si Twitch refuse le code                              |
| `auth.refresh` | `{ refreshToken }` | `{ session }`, `null` si le token est inconnu, expiré, révoqué ou réutilisé |
| `auth.logout`  | `{ refreshToken }` | `{ revoked }`, `false` si la session était déjà révoquée ou inconnue        |

Une `session` contient `accessToken`, `accessTokenExpiresAt`, `refreshToken`, `refreshTokenExpiresAt` et `user`. La gateway en tire le corps de `POST /auth/refresh` avec `authAccessSchema` : la même session, sans le refresh token. US2 ajoutera le changement de rôle. Côté gateway :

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
export TWITCH_CLIENT_ID=... TWITCH_CLIENT_SECRET=... TWITCH_REDIRECT_URI=http://localhost:3000/auth/twitch/callback
pnpm exec prisma migrate deploy
pnpm dev
```

```sh
pnpm test --project back                                # tests unitaires, sans réseau ni base
pnpm --filter @hypeclip/user-service test:integration   # NATS et Postgres de docker-compose (pnpm stack), base migrée
```

Les tests d'intégration demandent la stack locale, la base migrée (`prisma migrate deploy`), et lisent `DATABASE_URL` s'il est défini :

- `users.integration.test.ts` lance deux réplicas dans le même groupe de file NATS et vérifie que chaque requête est traitée une seule fois ;
- `session.integration.test.ts` rejoue sur Postgres le vol d'un refresh token (#59), une déconnexion concurrente d'une rotation et d'une grâce, et des renouvellements simultanés.
