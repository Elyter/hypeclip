# US1 · Connexion Twitch : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** un visiteur se connecte avec Twitch, son compte est créé en `viewer`, l'access token de 15 min se renouvelle seul par un refresh token à usage unique, et la déconnexion le révoque.

**Architecture:** la gateway mène la danse OAuth (redirection, `state`, cookies) et relaie le `code` à `user-service` par NATS (`auth.login`, `auth.refresh`, `auth.logout`). `user-service` échange le code auprès de Twitch, crée ou met à jour le compte, et gère des refresh tokens opaques dont seule l'empreinte SHA-256 est en base (rotation, famille, grâce de 30 s, révocation sur réutilisation). Le front garde l'access token en mémoire et renouvelle par cookie `httpOnly`.

**Tech Stack:** NestJS 12 (microservice NATS, HTTP Express), Prisma 7.10 (schéma `identity`), zod 4, `@hypeclip/auth` (RS256), React 19 + TanStack Query + react-router 8, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-07-us1-twitch-login-design.md`

## Global Constraints

- Code, identifiants et commits en anglais ; commentaires, docs et textes d'UI en français. Prettier : pas de point-virgule, guillemets simples, 100 colonnes. Aucun warning ESLint, pas de `any` sans `eslint-disable` commenté.
- Conventional commits, scope = app ou package (`feat(user): …`, `feat(contracts): …`). Chaque commit se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests `*.spec.ts` à côté du code (Nest, packages), `*.test.tsx` (front). Rien qui demande un réseau, NATS ou Postgres dans les specs.
- **Pas de suite complète sur ce VPS** : lancer seulement le fichier de test touché (`pnpm exec vitest run <fichier>`), plus `lint`/`typecheck` de l'app touchée. La suite complète tourne sur la CI (GitHub Actions) à la PR.
- Avant `vitest`/`typecheck` d'une app : `pnpm build:packages` si un package (`contracts`, `auth`) a changé.
- Aucun token (access, refresh, Twitch) dans une URL, `localStorage`, un corps de log ou un message d'erreur.
- Durées : access token 15 min (`ACCESS_TOKEN_TTL_SECONDS` existant) ; refresh token 30 jours ; grâce 30 s ; timeout d'un appel Twitch 4 s ; délai NATS de `auth.login` côté gateway 10 s.
- Cookies : `hc_refresh` (`httpOnly`, `SameSite=Lax`, `Path=/auth`) et `hc_oauth_state` (`httpOnly`, `SameSite=Lax`, `Path=/auth/twitch`, 10 min). `Secure` quand `TWITCH_REDIRECT_URI` est en `https`.
- Propriété : PR 1 ne touche que `apps/user-service`, `packages/contracts` (relu par William), `docker-compose.yml`, `.env.example`, `docs/`. PR 2 touche `apps/gateway` et `apps/front` (relue par César). `packages/twitch` n'est pas modifié.

## Review Focus

1. **Deux `auth.refresh` simultanés avec le même token** (deux onglets sans verrou, F5) : les deux reçoivent une session, la famille n'est pas révoquée. → test `refresh: un second renouvellement du même token dans les 30 s reçoit une session sans révoquer` (Task 5) et `refresh: rotation perdue (course) retombe sur la grâce` (Task 5).
2. **Compte Twitch dont le login a changé** : la connexion met à jour `login`/`display_name` sans toucher au rôle. → test `upsertFromTwitch: met à jour login et displayName, garde le rôle` (Task 5).
3. **Callback rejoué ou forgé** (pas de cookie `state`, `state` différent, `code` déjà utilisé) : redirection `?login=error`, aucun cookie de refresh posé, pas d'appel NATS sans `state` valide. → tests du callback (Task 9).
4. **Twitch lent ou en panne pendant la connexion** : le visiteur revient sur le front avec `?login=error`, pas une page 502 brute. → test `callback: erreur NATS → 302 ?login=error` (Task 9) et timeouts 504/503 du client (Task 3).
5. **Refresh token d'un compte supprimé** : `session: null`, pas d'exception. → test `refresh: compte supprimé → null` (Task 5).

---

## PR 1 — `feat/us1-twitch-login` (base `develop`)

### Task 1: Contrats NATS `auth.*`

**Files:**

- Create: `packages/contracts/src/auth.ts`
- Modify: `packages/contracts/src/requests.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/requests.spec.ts`, `docs/nats.md` (tableau « Requêtes »)

**Interfaces — Produces** (exportés par `@hypeclip/contracts`) :

```ts
authCodeSchema = z.string().min(1).max(512)
refreshTokenSchema = z.string().regex(/^[\w-]{43}$/)        // 32 octets base64url
authSessionSchema = z.object({ accessToken: z.string().min(1), accessTokenExpiresAt: timestampSchema,
  refreshToken: refreshTokenSchema, refreshTokenExpiresAt: timestampSchema, user: userSchema })
authAccessSchema = authSessionSchema.omit({ refreshToken: true, refreshTokenExpiresAt: true }) // corps HTTP de POST /auth/refresh
authLoginRequestSchema = z.object({ code: authCodeSchema })
authRefreshRequestSchema = authLogoutRequestSchema = z.object({ refreshToken: refreshTokenSchema })
authSessionResponseSchema = z.object({ session: authSessionSchema.nullable() })  // réponse de auth.login et auth.refresh
authLogoutResponseSchema = z.object({ revoked: z.boolean() })
types: AuthSession, AuthAccess, AuthLoginRequest, AuthRefreshRequest, AuthLogoutRequest, AuthSessionResponse, AuthLogoutResponse
requestSubjects.authLogin = 'auth.login', .authRefresh = 'auth.refresh', .authLogout = 'auth.logout'
```

- [ ] **Step 1: Tests** — dans `requests.spec.ts`, ajouter un exemple valide par sujet dans `samples` (le test existant échoue s'il en manque un), puis :
  - `auth.refresh refuse un refresh token qui n'a pas 43 caractères base64url` (`'a'.repeat(42)`, `'a'.repeat(43) + '='`, `'a+'.repeat(21) + 'a'` → `parseRequest` lève)
  - `auth.login refuse un code vide ou de plus de 512 caractères`
  - `authAccessSchema ne contient pas le refresh token` (`authAccessSchema.parse(session)` n'a pas de clé `refreshToken`)
- [ ] **Step 2:** `pnpm --filter @hypeclip/contracts exec vitest run src/requests.spec.ts` → FAIL (sujets inconnus).
- [ ] **Step 3:** écrire `auth.ts`, ajouter les sujets et contrats dans `requests.ts`, les exports dans `index.ts`. Commentaires JSDoc en français comme dans `user.ts`.
- [ ] **Step 4:** même commande → PASS ; `pnpm --filter @hypeclip/contracts lint typecheck` propres.
- [ ] **Step 5:** `docs/nats.md` : trois lignes dans le tableau des requêtes (traité par `user-service`, appelé par `gateway`).
- [ ] **Step 6:** commit `feat(contracts): add auth login, refresh and logout request contracts`.

### Task 2: Configuration Twitch de `user-service`

**Files:** Modify `apps/user-service/src/config.ts`, `apps/user-service/src/config.spec.ts`

**Interfaces — Produces:** `UserServiceConfig.twitch: { clientId: string; clientSecret: string; redirectUri: string }`.

- [ ] **Step 1: Tests** (`config.spec.ts`, à côté des tests existants) :
  - `lit TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET et TWITCH_REDIRECT_URI`
  - `it.each(['TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET', 'TWITCH_REDIRECT_URI'])('refuse de démarrer sans %s')` → message contient le nom de la variable et `docs/auth.md`
  - `refuse une TWITCH_REDIRECT_URI qui n'est pas une URL http(s)` (`'localhost:3000/cb'`, `'ftp://x/cb'`)
- [ ] **Step 2:** `pnpm --filter @hypeclip/user-service exec vitest run src/config.spec.ts` → FAIL.
- [ ] **Step 3:** implémenter dans `loadConfig` (même style que `DATABASE_URL` : `trim()`, erreur `'<VAR> manquante (docs/auth.md)'`).
- [ ] **Step 4:** PASS. Mettre à jour les configs de test construites ailleurs si `typecheck` l'exige (`token.service.spec.ts` caste déjà).
- [ ] **Step 5:** commit `feat(user): read twitch oauth settings from the environment`.

### Task 3: Client OAuth Twitch

**Files:** Create `apps/user-service/src/twitch/twitch-oauth.client.ts`, `apps/user-service/src/twitch/twitch-oauth.client.spec.ts`

**Interfaces — Produces:**

```ts
export const TWITCH_REQUEST_TIMEOUT_MS = 4000
export const TWITCH_FETCH = Symbol('TWITCH_FETCH')            // fournit typeof fetch
export interface TwitchIdentity { displayName: string; id: string; login: string }
export class TwitchOAuthError extends Error { readonly status: number }  // 502 illisible, 503 injoignable, 504 timeout, sinon statut Twitch
@Injectable() export class TwitchOAuthClient {
  constructor(@Inject(USER_SERVICE_CONFIG) config: UserServiceConfig, @Inject(TWITCH_FETCH) fetch: typeof fetch)
  exchangeCode(code: string): Promise<string | null>   // access token Twitch de l'utilisateur ; null si Twitch répond 400 (code refusé/expiré/déjà utilisé)
  getUser(accessToken: string): Promise<TwitchIdentity>
  revoke(accessToken: string): Promise<void>           // ne lève jamais (journalise en warn sans le token)
}
```

Endpoints : `POST https://id.twitch.tv/oauth2/token` (corps `URLSearchParams` : `client_id`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri`) ; `GET https://api.twitch.tv/helix/users` (`Authorization: Bearer <t>`, `Client-Id`) ; `POST https://id.twitch.tv/oauth2/revoke` (`client_id`, `token`). Chaque appel avec `AbortSignal.timeout(TWITCH_REQUEST_TIMEOUT_MS)`. `getUser` valide la réponse : `data[0]` avec `id` (`twitchUserIdSchema`), `login` (`channelLoginSchema`), `display_name` non vide, sinon 502.

- [ ] **Step 1: Tests** avec un faux `fetch` (modèle : `packages/twitch/src/twitch-client.spec.ts`) :
  - `exchangeCode envoie le code, le secret et la redirect_uri, et renvoie l'access token`
  - `exchangeCode renvoie null quand Twitch refuse le code (400)`
  - `exchangeCode lève 502 sur un 200 sans access_token`, `lève 504 sur un timeout`, `lève 503 sur une erreur réseau`, `lève le statut de Twitch sur un 500`
  - `getUser renvoie id, login et displayName du compte`
  - `getUser lève 502 si data est vide ou si le login est hors format`
  - `revoke n'échoue pas quand Twitch est injoignable`
  - `aucun message d'erreur ne contient le code, le secret ou le token` (vérifier `error.message` dans les cas d'échec)
- [ ] **Step 2:** `pnpm --filter @hypeclip/user-service exec vitest run src/twitch` → FAIL.
- [ ] **Step 3:** implémenter.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** commit `feat(user): exchange twitch oauth codes for the user identity`.

### Task 4: Table `refresh_tokens` et règle de renouvellement

**Files:**

- Modify: `apps/user-service/prisma/schema.prisma`
- Create: `apps/user-service/prisma/migrations/20261207140000_refresh_tokens/migration.sql`
- Create: `apps/user-service/src/sessions/refresh-token.ts`, `refresh-token.spec.ts`

**Interfaces — Produces:**

```ts
// refresh-token.ts
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const REFRESH_GRACE_MS = 30_000
export function generateRefreshToken(): string            // randomBytes(32).toString('base64url'), 43 caractères
export function hashRefreshToken(token: string): string   // sha256 hex
export interface TokenState { expiresAt: Date; revokedAt: Date | null; usedAt: Date | null }
export type RefreshDecision = 'grace' | 'invalid' | 'reuse' | 'rotate'
export function decideRefresh(token: TokenState | null, successor: TokenState | null, now: Date): RefreshDecision
```

Modèle Prisma `RefreshToken` (`@@map("refresh_tokens")`) : `id` UUID v7, `userId` (FK `User`, `onDelete: Cascade`), `familyId` UUID, `tokenHash` (`String @unique`, hex), `expiresAt`, `usedAt?`, `revokedAt?`, `replacedById?` (UUID, relation sur soi, `onDelete: SetNull`, `@unique`), `createdAt` ; colonnes en snake_case, `Timestamptz(3)` ; `@@index([familyId])`, `@@index([userId])`. `User` gagne `refreshTokens RefreshToken[]`.

Règle de `decideRefresh` (spec § `auth.refresh`) : `null`, révoqué ou `expiresAt <= now` → `invalid` ; `usedAt` nul → `rotate` ; `now - usedAt < REFRESH_GRACE_MS` et `successor` actif (ni utilisé, ni révoqué, ni expiré) → `grace` ; sinon → `reuse`.

- [ ] **Step 1: Tests** (`refresh-token.spec.ts`) :
  - `generateRefreshToken produit 43 caractères base64url, différents à chaque appel` (et accepté par `refreshTokenSchema`)
  - `hashRefreshToken est stable et ne contient pas le token`
  - `decideRefresh` en `it.each` : inconnu → invalid ; révoqué → invalid ; expiré → invalid ; actif → rotate ; utilisé il y a 10 s, remplaçant actif → grace ; utilisé il y a 31 s → reuse ; utilisé il y a 10 s, remplaçant déjà utilisé → reuse ; utilisé il y a 10 s, remplaçant révoqué → reuse ; utilisé, sans remplaçant → reuse ; utilisé il y a exactement 30 s → reuse
- [ ] **Step 2:** `pnpm --filter @hypeclip/user-service exec vitest run src/sessions/refresh-token.spec.ts` → FAIL.
- [ ] **Step 3:** implémenter `refresh-token.ts`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** modifier `schema.prisma`, puis générer le SQL sans base : `cd apps/user-service && git show develop:apps/user-service/prisma/schema.prisma > /tmp/claude-1001/old.prisma` (scratchpad) et `pnpm exec prisma migrate diff --from-schema <old> --to-schema prisma/schema.prisma --script > prisma/migrations/20261207140000_refresh_tokens/migration.sql`. Relire le SQL (FK, index uniques, cascade). `pnpm exec prisma generate`.
- [ ] **Step 6:** `pnpm --filter @hypeclip/user-service typecheck` propre ; commit `feat(user): add refresh tokens table and rotation rule`.

### Task 5: Sessions : stockage, connexion, renouvellement, déconnexion

**Files:**

- Create: `apps/user-service/src/sessions/refresh-token.store.ts`, `session.service.ts`, `session.service.spec.ts`, `refresh-token.store.spec.ts`
- Modify: `apps/user-service/src/users/users.service.ts`, `users.service.spec.ts`, `users.module.ts` (exporter `UsersService`)

**Interfaces:**

- Consumes: `TokenService.issueAccessToken(claims)`, `ACCESS_TOKEN_TTL_SECONDS` (`@hypeclip/auth`), Task 4, `TwitchIdentity` (Task 3), `AuthSession` (Task 1).
- Produces:

```ts
// users.service.ts
UsersService.upsertFromTwitch(identity: TwitchIdentity): Promise<User>   // upsert sur twitchId ; update: login, displayName seulement

// refresh-token.store.ts
export interface StoredRefreshToken { expiresAt: Date; familyId: string; id: string; replacedById: string | null;
  revokedAt: Date | null; usedAt: Date | null; userId: string }
@Injectable() export class RefreshTokenStore {
  findByHash(tokenHash: string): Promise<StoredRefreshToken | null>
  findById(id: string): Promise<StoredRefreshToken | null>
  create(data: { expiresAt: Date; familyId: string; tokenHash: string; userId: string }): Promise<StoredRefreshToken>
  /** Dans une transaction : réclame `old` (updateMany conditionnel usedAt/revokedAt nuls), crée le
   *  remplaçant, pointe replacedById, révoque les autres tokens actifs de la famille. null si un
   *  autre renouvellement a réclamé `old` d'abord (rien n'est écrit). */
  rotate(old: StoredRefreshToken, next: { expiresAt: Date; tokenHash: string }, now: Date): Promise<StoredRefreshToken | null>
  revokeFamily(familyId: string, now: Date): Promise<number>   // révoque les lignes non révoquées
}

// session.service.ts
@Injectable() export class SessionService {
  open(user: User): Promise<AuthSession>                         // nouvelle famille (randomUUID)
  refresh(refreshToken: string): Promise<AuthSession | null>
  logout(refreshToken: string): Promise<boolean>                 // true si au moins une ligne révoquée
}
```

Pas de SQL brut ni de `SELECT … FOR UPDATE` : la réclamation par `updateMany` conditionnel suffit à sérialiser deux rotations du même token (écart d'implémentation assumé, à reporter dans le spec et `docs/auth.md`). `refresh` : `rotate` → `store.rotate` ; s'il renvoie `null`, relire le token et redécider une seule fois (le perdant tombe en `grace`). `grace` → `store.create` dans la famille. `reuse` → `revokeFamily` + `Logger.warn` avec `userId` et `familyId`. Puis `users.findById(userId)` : `null` → `null`. `accessTokenExpiresAt = now + ACCESS_TOKEN_TTL_SECONDS`, `refreshTokenExpiresAt = now + REFRESH_TOKEN_TTL_MS`.

- [ ] **Step 1: Tests `session.service.spec.ts`** avec un faux store en mémoire (classe dans le fichier de test, qui respecte le contrat de `rotate`, y compris le `null` en cas de course), un faux `UsersService` et un vrai `TokenService` (clé générée comme dans `token.service.spec.ts`), `vi.useFakeTimers()` pour le temps :
  - `open: la session porte un access token vérifiable, un refresh token de 43 caractères et l'utilisateur`
  - `open: seule l'empreinte du refresh token est stockée`
  - `refresh: rotation, l'ancien token est marqué utilisé et un nouveau est émis dans la même famille`
  - `refresh: l'access token porte le rôle actuel de l'utilisateur en base`
  - `refresh: un second renouvellement du même token dans les 30 s reçoit une session sans révoquer`
  - `refresh: rotation perdue (course) retombe sur la grâce` (le faux store renvoie `null` au premier `rotate`)
  - `refresh: réutilisation après 30 s révoque toute la famille, y compris le dernier token`
  - `refresh: après une grâce, la rotation suivante révoque le token orphelin`
  - `refresh: token inconnu, expiré ou révoqué → null`
  - `refresh: compte supprimé → null`
  - `logout: révoque la famille ; le token et son remplaçant ne renouvellent plus` ; `logout: token inconnu → false, sans erreur` ; `logout deux fois → true puis false`
- [ ] **Step 2: Tests `refresh-token.store.spec.ts`** (faux Prisma, vérifie les appels) : `rotate renvoie null sans rien créer quand updateMany ne réclame aucune ligne` ; `rotate réclame avec usedAt et revokedAt nuls et expiresAt > now` ; `revokeFamily ne touche que les lignes non révoquées de la famille`.
- [ ] **Step 3: Tests `users.service.spec.ts`** : `upsertFromTwitch: crée le compte en viewer (rôle non fourni à la création)` ; `upsertFromTwitch: met à jour login et displayName, garde le rôle` (l'`update` ne contient pas `role`).
- [ ] **Step 4:** `pnpm --filter @hypeclip/user-service exec vitest run src/sessions src/users/users.service.spec.ts` → FAIL.
- [ ] **Step 5:** implémenter store, service, `upsertFromTwitch`.
- [ ] **Step 6:** PASS ; commit `feat(user): issue, rotate and revoke refresh token sessions`.

### Task 6: Handlers NATS `auth.login`, `auth.refresh`, `auth.logout`

**Files:**

- Create: `apps/user-service/src/auth/auth.controller.ts`, `auth.controller.spec.ts`, `auth.service.ts`, `auth.service.spec.ts`, `auth.module.ts`
- Modify: `apps/user-service/src/app.module.ts`, `apps/user-service/src/users/users.integration.test.ts` (rien si non concerné)

**Interfaces:**

- Consumes: Tasks 1, 3, 5 ; `parseRpcRequest` (`src/rpc.ts`).
- Produces: `AuthService.login(code: string): Promise<AuthSession | null>` ; `AuthController` avec `@MessagePattern(requestSubjects.authLogin|authRefresh|authLogout)` renvoyant `ResponsePayload<'auth.login'>` etc. ; `AuthModule` (imports `PrismaModule`, `TokensModule`, `UsersModule` ; providers `AuthService`, `SessionService`, `RefreshTokenStore`, `TwitchOAuthClient`, `{ provide: TWITCH_FETCH, useValue: globalThis.fetch.bind(globalThis) }`).

`login` : `exchangeCode` → `null` ⇒ `null` ; `getUser` ; `void revoke(...)` sans attendre ; `upsertFromTwitch` ; `sessions.open(user)`. Les `TwitchOAuthError` remontent (le transport en fait une erreur RPC, la gateway un 502).

- [ ] **Step 1: Tests** :
  - `auth.service.spec.ts` : `login: code refusé → null, aucun compte créé` ; `login: crée ou met à jour le compte puis ouvre une session` ; `login: révoque le token Twitch sans attendre` ; `login: Twitch en panne → l'erreur remonte`
  - `auth.controller.spec.ts` (modèle : `users.controller.spec.ts`) : chaque sujet renvoie la réponse du contrat ; `auth.refresh refuse un token hors format sans interroger la base` (`RpcException`, `code: 'INVALID_REQUEST'`, `subject: 'auth.refresh'`) ; `auth.login: session nulle → { session: null }`
- [ ] **Step 2:** `pnpm --filter @hypeclip/user-service exec vitest run src/auth` → FAIL.
- [ ] **Step 3:** implémenter, brancher `AuthModule` dans `AppModule`.
- [ ] **Step 4:** PASS ; `pnpm --filter @hypeclip/user-service lint typecheck` propres ; `pnpm --filter @hypeclip/user-service build` passe.
- [ ] **Step 5:** commit `feat(user): handle auth login, refresh and logout over nats`.

### Task 7: Infra et docs de PR 1

**Files:** Modify `docker-compose.yml`, `.env.example`, `docs/auth.md`, `docs/setup.md` (tableau « Variables reçues »), `docs/superpowers/specs/2026-12-07-us1-twitch-login-design.md` (verrou → réclamation conditionnelle)

- [ ] **Step 1:** `docker-compose.yml` : `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_REDIRECT_URI` à `user-service` (avec `:-` comme `JWT_PRIVATE_KEY`) ; `TWITCH_CLIENT_ID`, `TWITCH_REDIRECT_URI`, `FRONT_URL` à la gateway (ignorées tant que PR 2 n'est pas mergée ; commentaire). Le secret n'entre pas dans la gateway.
- [ ] **Step 2:** `.env.example` : `TWITCH_REDIRECT_URI=http://localhost:3000/auth/twitch/callback` (commentaire : à déclarer dans la console Twitch de l'app), `FRONT_URL=http://localhost:5173`.
- [ ] **Step 3:** `docs/auth.md` : section « Connexion avec Twitch » (flux, schéma du spec), « Refresh tokens » (empreinte, famille, rotation, grâce 30 s, réutilisation, déconnexion, limites), table `refresh_tokens`, sujets NATS, variables, contrainte « même site » ; remplacer « renouvellement : US1 » et « US1 et US2 ajouteront les leurs ».
- [ ] **Step 4:** `pnpm format:check` (fichiers touchés) ; `docker compose config -q` si disponible, sinon relire le YAML.
- [ ] **Step 5:** commit `docs(auth): document twitch login and refresh tokens` (+ `feat(infra): pass twitch oauth settings to user-service and gateway` si séparé).
- [ ] **Step 6:** pousser la branche, ouvrir PR 1 vers `develop` (modèle `.github/pull_request_template.md`, « Refs #8 », pas « Closes »), lier la PR, attendre la CI en arrière-plan et lire le résultat.

---

## PR 2 — `feat/us1-twitch-login-web` (gateway + front, brouillon)

### Task 8: Branche empilée et délai par requête dans `NatsRequester`

**Files:** Modify `apps/gateway/src/nats/nats-requester.ts`, `nats-requester.spec.ts`

**Interfaces — Produces:** `NatsRequester.request<S>(subject: S, payload: RequestPayload<S>, options?: { timeoutMs?: number }): Promise<ResponsePayload<S>>` (défaut `REQUEST_TIMEOUT_MS`).

- [ ] **Step 1:** `git switch -c feat/us1-twitch-login-web feat/us1-twitch-login && git merge origin/feat/t9-gateway origin/feat/us8-feed` ; résoudre les conflits (`requests.ts`, `index.ts`, `docs/nats.md` : garder `clip.list` et `auth.*`) ; `pnpm install`.
- [ ] **Step 2: Test** : `request respecte le délai passé en option` (faux client qui ne répond jamais, `vi.useFakeTimers()`, 504 après 10 000 ms et pas à 3 000 ms).
- [ ] **Step 3:** FAIL → implémenter → `pnpm --filter @hypeclip/gateway exec vitest run src/nats` PASS.
- [ ] **Step 4:** commit `feat(gateway): allow a per-request nats timeout`.

### Task 9: Routes `/auth` de la gateway

**Files:**

- Create: `apps/gateway/src/auth/auth.controller.ts`, `apps/gateway/src/auth/cookies.ts`, `apps/gateway/src/auth/auth.controller.spec.ts`
- Modify: `apps/gateway/src/config.ts`, `config.spec.ts`, `app.module.ts`, `configure-app.ts`, `docs/gateway.md`

**Interfaces:**

- Consumes: Task 8, contrats Task 1 (`authAccessSchema` pour Swagger).
- Produces: `GatewayConfig.frontUrl: string`, `GatewayConfig.twitch: { clientId: string; redirectUri: string }` (gateway refuse de démarrer si `TWITCH_CLIENT_ID` ou `TWITCH_REDIRECT_URI` manque ; `FRONT_URL` par défaut `http://localhost:5173`) ; `AppModule.forRoot` reçoit aussi `frontUrl` et `twitch` et fournit `AUTH_HTTP_CONFIG` ; `cookies.ts` : `readCookie(header: string | undefined, name: string): string | undefined`.

Comportement : spec § Gateway, tableau des routes, au mot près (codes, cookies, redirections `FRONT_URL`, `?login=error|cancelled`). Comparaison du `state` avec `timingSafeEqual` (longueurs différentes → refus). Cookies posés par `res.cookie` d'Express (`@Res({ passthrough: true })`). `configureApp` : `enableCors({ credentials: true, origin })`. Toutes les routes `@Public()`, tag Swagger `auth`, réponses documentées.

- [ ] **Step 1: Tests** (`auth.controller.spec.ts`, gateway entière sur un port libre avec faux client NATS, comme `app.spec.ts`, `redirect: 'manual'`) :
  - `GET /auth/twitch redirige vers Twitch avec client_id, redirect_uri, response_type=code et un state égal au cookie hc_oauth_state`
  - `callback: state absent, sans cookie ou différent → 302 FRONT_URL?login=error, sans appel NATS ni cookie hc_refresh`
  - `callback: error=access_denied → 302 FRONT_URL?login=cancelled`
  - `callback: session → cookie hc_refresh httpOnly SameSite=Lax Path=/auth, 302 FRONT_URL, state effacé, auth.login appelé avec { code } et un délai de 10 s`
  - `callback: session nulle → ?login=error` ; `callback: erreur NATS → 302 ?login=error`
  - `POST /auth/refresh sans cookie → 401 sans appel NATS`
  - `POST /auth/refresh: session → 200 { accessToken, accessTokenExpiresAt, user } sans refreshToken dans le corps, nouveau cookie`
  - `POST /auth/refresh: session nulle → 401 et cookie effacé`
  - `POST /auth/logout: appelle auth.logout, efface le cookie, 204 ; sans cookie → 204 sans appel NATS`
  - `Secure seulement quand TWITCH_REDIRECT_URI est en https`
  - `CORS: Access-Control-Allow-Credentials: true pour l'origine du front`
  - `config.spec.ts` : variables lues, refus sans `TWITCH_CLIENT_ID`/`TWITCH_REDIRECT_URI`, `FRONT_URL` par défaut
- [ ] **Step 2:** FAIL → implémenter → `pnpm --filter @hypeclip/gateway exec vitest run src/auth src/config.spec.ts src/app.spec.ts` PASS ; `lint typecheck` propres.
- [ ] **Step 3:** `docs/gateway.md` : routes `/auth` dans le tableau, section cookies/CSRF/même site, variables.
- [ ] **Step 4:** commit `feat(gateway): add twitch login, refresh and logout routes`.

### Task 10: Connexion côté front

**Files:**

- Create: `apps/front/src/auth/session.ts`, `apps/front/src/auth/AuthProvider.tsx`, `apps/front/src/auth/AuthProvider.test.tsx`, `apps/front/src/components/AuthButton.tsx`, `apps/front/src/components/AuthButton.test.tsx`
- Modify: `apps/front/src/api/client.ts`, `apps/front/src/api/fake-api.ts`, `apps/front/src/components/Layout.tsx`, `apps/front/src/App.tsx`, `docs/front.md`

**Interfaces — Produces:**

```ts
// auth/session.ts : l'access token en mémoire, partagé avec le client API
export function getAccessToken(): string | undefined
export function setAccessToken(token: string | undefined): void
export function setUnauthorizedHandler(handler: (() => Promise<boolean>) | undefined): void  // renvoie true si le renouvellement a réussi
export function refreshAccess(): Promise<AuthAccess | null>   // POST /auth/refresh, credentials: 'include', sous navigator.locks 'hypeclip-auth-refresh' (sans verrou si absent) ; 401 → null ; valide avec authAccessSchema
export function logoutRequest(): Promise<void>                 // POST /auth/logout, credentials: 'include'
export const REFRESH_MARGIN_MS = 60_000

// AuthProvider.tsx
type AuthState = { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: User }
export function AuthProvider({ children }): JSX.Element
export function useAuth(): AuthState & { logout(): Promise<void>; loginUrl: string }   // loginUrl = `${apiBaseUrl()}/auth/twitch`
```

`client.ts` : `getJson` ajoute `Authorization: Bearer` si un token est présent ; sur 401 avec token, appelle le handler et rejoue une fois. `AuthProvider` : au montage `refreshAccess()` ; programme le suivant à `accessTokenExpiresAt - REFRESH_MARGIN_MS` ; échec → `anonymous` ; lit et retire `?login=error|cancelled` (message court en français : « La connexion avec Twitch a échoué. » / « Connexion annulée. »). `AuthButton` : `loading` → bouton désactivé ; `anonymous` → lien « Se connecter avec Twitch » vers `loginUrl` ; `authenticated` → nom affiché + bouton « Se déconnecter ». `fake-api` : `POST /auth/refresh` → 401, `POST /auth/logout` → 204.

- [ ] **Step 1: Tests** (`fetch` remplacé par `vi.stubGlobal`, timers simulés) :
  - `AuthProvider: au chargement, une session valide passe en authenticated` ; `401 → anonymous`
  - `AuthProvider: renouvelle une minute avant l'expiration`
  - `AuthProvider: l'access token n'est jamais écrit dans localStorage ni sessionStorage`
  - `AuthProvider: ?login=error affiche le message et retire le paramètre de l'URL`
  - `client: un 401 déclenche un renouvellement puis rejoue l'appel une seule fois`
  - `AuthButton: lien vers /auth/twitch quand anonyme ; nom et déconnexion quand connecté ; la déconnexion appelle POST /auth/logout et repasse anonyme`
- [ ] **Step 2:** FAIL → implémenter → `pnpm --filter @hypeclip/front exec vitest run src/auth src/components/AuthButton.test.tsx src/App.test.tsx` PASS ; `lint typecheck` propres.
- [ ] **Step 3:** `docs/front.md` : connexion, `AuthProvider`, renouvellement, verrou entre onglets.
- [ ] **Step 4:** commit `feat(front): sign in with twitch and refresh the session silently`.
- [ ] **Step 5:** pousser, ouvrir PR 2 en brouillon vers `develop` (« Closes #8 », dépend de PR 1, #40, #42), lier la PR, attendre la CI en arrière-plan.
