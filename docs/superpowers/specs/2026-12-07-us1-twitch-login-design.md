# US1 · Se connecter avec son compte Twitch : design

- **Issue** : #8 (US1), responsable Eliott
- **Date** : 2026-12-07
- **Dépend de** : #35 (T8, mergée), #40 (gateway, César), #36 et #42 (front, César), #39 (contrat `clip.list`, conflit trivial dans `requests.ts`)

## Intention

Un visiteur clique sur « Se connecter avec Twitch », autorise Hypeclip sur Twitch, et revient sur le site connecté. Sans connexion, rien de personnel n'existe : US2 (rôles), US10 (suivre une chaîne), les pages streamer et admin en dépendent. La connexion doit rester sûre (le projet est noté sur la partie DevSecOps) sans gêner l'utilisateur : il ne doit jamais se reconnecter tant qu'il revient au moins une fois par mois.

### Critères d'acceptation (issue #8)

1. Le bouton « Se connecter avec Twitch » redirige vers Twitch, puis revient sur le site connecté.
2. Un compte est créé à la première connexion avec le rôle viewer.
3. L'access token expire au bout de 15 min et se renouvelle sans action de l'utilisateur.
4. La déconnexion révoque le refresh token.

## Objectifs, non-objectifs, anti-objectifs

**Objectifs** : les 4 critères ; refresh tokens à usage unique avec détection de réutilisation ; le secret Twitch ne quitte pas `user-service` ; tout le code testé sans réseau (faux fetch Twitch, faux client NATS, faux Prisma), comme le reste du dépôt.

**Non-objectifs** : changer un rôle (US2) ; lister ou révoquer les sessions d'un compte ; authentifier le WebSocket (US9) ; garder le token Twitch de l'utilisateur pour appeler Twitch en son nom ; protéger les pages `/settings` et `/admin` côté front (la gateway reste la barrière ; le front pourra masquer les liens, mais ce n'est pas demandé ici).

**Anti-objectifs** (échec même si « ça marche ») :

- un token (access ou refresh) dans une URL, dans `localStorage` ou dans les logs ;
- un refresh token stocké en clair en base ;
- la gateway qui détient le secret Twitch, ou `user-service` qui crée un compte sur la seule parole de la gateway ;
- un utilisateur déconnecté au hasard parce que deux onglets se renouvellent en même temps.

## Contraintes

- Architecture : la gateway est le seul point d'entrée HTTP ; les services se parlent par requêtes NATS dont les schémas sont dans `@hypeclip/contracts` (`requestContracts`). `user-service` n'expose que `/health` en HTTP.
- `user-service` possède le schéma Postgres `identity` (Prisma 7, rôle `identity_svc`). Migrations via `prisma migrate dev`, appliquées par `user-service-migrate`.
- Access tokens existants : RS256, 15 min, claims `{ sub, role }`, signés par `TokenService` (`@hypeclip/auth`). On ne change pas leur format.
- `user-service` tourne en plusieurs réplicas (groupe de file NATS) : rien d'état en mémoire entre deux requêtes.
- Propriété : `user-service`, `packages/auth`, `infra/`, `docker-compose*.yml` à Eliott ; `apps/gateway`, `apps/front` à César ; `packages/contracts` à William ; `packages/twitch` à Raph (on n'y touche pas).
- Conventions : code et commits en anglais, docs et commentaires en français, Prettier sans point-virgule, aucun warning ESLint, tests `*.spec.ts` à côté du code.

## Approches considérées

**Qui échange le code OAuth contre l'identité Twitch ?**

| Approche                                                            | Pour                                                                                                                | Contre                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **`user-service` (retenue)** : la gateway relaie le `code` par NATS | Le secret Twitch reste dans `user-service` ; l'identité vient de Twitch, vérifiée par le service qui crée le compte | Un aller-retour NATS de plus pendant la connexion (latence Twitch dominante de toute façon) |
| La gateway échange le code et envoie `{ twitchId, login }`          | Moins de code dans `user-service`                                                                                   | La gateway détient le secret ; `user-service` croit la gateway sur l'identité               |
| Route HTTP publique sur `user-service`                              | Pas de relais                                                                                                       | Casse « gateway point d'entrée unique »                                                     |

**Où vivent les refresh tokens ?**

| Approche                                                                         | Pour                                                                                       | Contre                                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| **Postgres, schéma `identity` (retenue)** : empreinte SHA-256, rotation, famille | Détection de réutilisation fiable (transaction), historique, déjà en place dans le service | Expiration à filtrer dans les requêtes (pas de TTL natif)                                  |
| Redis avec TTL                                                                   | Expiration gratuite                                                                        | Détection de réutilisation et historique fragiles ; `user-service` n'a pas de client Redis |

Choix d'Eliott : les deux approches retenues, avec un délai de grâce de 30 s sur la réutilisation des refresh tokens ; le travail est découpé en deux PR (voir [Livraison](#livraison)).

## Design

### Flux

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
  │                      │                                 │ upsert users, crée famille│
  │                      │◀─{ session }────────────────────│                           │
  │◀──302 FRONT_URL──────│ Set-Cookie refresh (httpOnly)   │                           │
  │──POST /auth/refresh─▶│──NATS auth.refresh─────────────▶│ rotation                  │
  │◀─{ accessToken, … }──│ Set-Cookie nouveau refresh      │                           │
```

L'access token n'apparaît jamais dans une URL : après le callback, le front le récupère par `POST /auth/refresh`.

### Contrats NATS (`packages/contracts`, nouveau fichier `auth.ts`)

Trois requêtes, traitées par `user-service`, appelées par la gateway :

| Sujet          | Requête            | Réponse                                                                                 |
| -------------- | ------------------ | --------------------------------------------------------------------------------------- |
| `auth.login`   | `{ code }`         | `{ session }`, `session: null` si Twitch refuse le code                                 |
| `auth.refresh` | `{ refreshToken }` | `{ session }`, `session: null` si le token est inconnu, expiré, révoqué ou déjà utilisé |
| `auth.logout`  | `{ refreshToken }` | `{ revoked }` : `true` si une famille active a été révoquée                             |

`session` :

```ts
{
  accessToken: string // JWT RS256 existant
  accessTokenExpiresAt: string // ISO 8601
  refreshToken: string // opaque, base64url de 32 octets
  refreshTokenExpiresAt: string // ISO 8601
  user: User // userSchema existant
}
```

- `code` : chaîne non vide, longueur bornée (Twitch : ~30 caractères ; borne à 512).
- `refreshToken` : `^[A-Za-z0-9_-]{43}$` (32 octets en base64url sans padding).
- Une session nulle plutôt qu'une erreur RPC : la gateway en fait un 401 sans toucher à `NatsRequester`, comme `user.get` renvoie `user: null`. Les pannes (Twitch injoignable, base indisponible) restent des erreurs RPC, que `NatsRequester` traduit déjà en 502/503/504.
- Ajout à `requestSubjects`, `requestContracts`, un exemple par sujet dans `requests.spec.ts`, lignes dans `docs/nats.md`. PR relue par William (CODEOWNERS).

### `user-service`

**Configuration** (nouvelles variables, le service refuse de démarrer si l'une manque) :

| Variable               | Rôle                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `TWITCH_CLIENT_ID`     | App Twitch (déjà dans `.env.example`, aujourd'hui pour le bot)                                    |
| `TWITCH_CLIENT_SECRET` | Secret de l'app, reçu par `user-service` seulement                                                |
| `TWITCH_REDIRECT_URI`  | `http://localhost:3000/auth/twitch/callback` en local ; doit être déclarée dans la console Twitch |

On réutilise l'app Twitch du bot (une seule app pour le projet) : il suffit d'y ajouter l'URL de redirection. _(Choix du builder, voir plus bas.)_

**Client OAuth Twitch** (`src/twitch/twitch-oauth.client.ts`, dans `user-service`, pas dans `packages/twitch` qui est à Raph et sert le bot) :

- `exchangeCode(code)` : `POST https://id.twitch.tv/oauth2/token` (`client_id`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri`). 400 de Twitch → code refusé (`null`). Autre échec → erreur (502/503/504 comme `TwitchApiError` de `packages/twitch`).
- `getUser(accessToken)` : `GET https://api.twitch.tv/helix/users` (`Authorization: Bearer`, `Client-Id`) → `{ id, login, display_name }`.
- Puis révocation du token Twitch (`POST https://id.twitch.tv/oauth2/revoke`), sans attendre ni échouer : on n'en a plus besoin.
- Aucun scope demandé : `helix/users` sans scope renvoie `id`, `login`, `display_name`.
- `fetch` injectable, comme `TwitchClient`, avec un timeout de 4 s par appel : la connexion fait deux appels en série et doit tenir dans le délai de la gateway pour `auth.login` (10 s, voir Gateway).

**Schéma** : migration `refresh_tokens` dans `identity` :

| Colonne          | Type                                     | Rôle                                                 |
| ---------------- | ---------------------------------------- | ---------------------------------------------------- |
| `id`             | UUID v7                                  |                                                      |
| `user_id`        | UUID, FK `users.id`, `ON DELETE CASCADE` |                                                      |
| `family_id`      | UUID                                     | Toutes les rotations issues d'une même connexion     |
| `token_hash`     | `bytea` ou texte hex, unique             | SHA-256 du token ; jamais le token lui-même          |
| `expires_at`     | timestamptz                              | 30 jours après émission                              |
| `used_at`        | timestamptz, nullable                    | Rempli à la rotation                                 |
| `replaced_by_id` | UUID, nullable, FK `refresh_tokens.id`   | Le token émis à la rotation (sert au délai de grâce) |
| `revoked_at`     | timestamptz, nullable                    | Rempli à la déconnexion ou à une réutilisation       |
| `created_at`     | timestamptz                              |                                                      |

Index sur `family_id` et `user_id`. Une empreinte SHA-256 simple suffit (pas de bcrypt) : le token a 256 bits d'entropie.

**`auth.login`** :

1. Valider la requête (`parseRpcRequest`).
2. `exchangeCode` → `null` : répondre `{ session: null }`.
3. `getUser`, puis `upsert` sur `twitch_id` : à la création `role = viewer` (défaut du schéma) ; à chaque connexion, mettre à jour `login` et `display_name` (ils changent sur Twitch). Le rôle n'est jamais modifié par la connexion.
4. Nouvelle famille, nouveau refresh token, access token signé avec le rôle lu en base. Répondre la session.

Un token est **actif** s'il n'est ni utilisé (`used_at`), ni révoqué (`revoked_at`), ni expiré. **Délai de grâce : 30 s** (choix d'Eliott).

**`auth.refresh`** (la rotation réclame le token par une mise à jour conditionnelle `used_at IS NULL AND revoked_at IS NULL`, dans une transaction : deux renouvellements simultanés du même token passent l'un après l'autre, le second relit le token et tombe dans le délai de grâce) :

1. Token inconnu, expiré ou révoqué → `{ session: null }`.
2. **Token actif** → rotation : `used_at = now()`, nouveau token dans la même famille, `replaced_by_id` pointé dessus. Les autres tokens encore actifs de la famille (voir le point 3) sont révoqués : après une rotation normale, une famille n'a qu'un token actif. Relire l'utilisateur (son rôle actuel, ce qui servira US2), signer un access token, répondre la session.
3. **Token déjà utilisé il y a moins de 30 s, et dont le remplaçant (`replaced_by_id`) est encore actif** → cas normal (F5 pendant un renouvellement, deux requêtes simultanées, gateway qui a abandonné) : émettre un nouveau token dans la famille, **sans** révoquer le remplaçant (le navigateur garde l'un des deux cookies ; l'autre sera révoqué à la prochaine rotation normale). Répondre la session.
4. **Token déjà utilisé, hors de ce cas** (plus de 30 s, ou le remplaçant a déjà servi ou a été révoqué) → réutilisation, probablement un vol : révoquer toute la famille (`revoked_at = now()` sur ses lignes actives), journaliser un avertissement (identifiants de compte et de famille, jamais le token). Répondre `{ session: null }`.

**`auth.logout`** : révoquer toute la famille du token (s'il existe et n'est pas déjà révoqué). Idempotent.

**Expiration des lignes** : pas de tâche de nettoyage dans cette US. Les lignes expirées restent (historique) ; à prévoir plus tard dans `job-runner` si la table grossit.

### Gateway (`apps/gateway`, sur la base de #40)

Nouvelles variables : `TWITCH_CLIENT_ID` (public), `TWITCH_REDIRECT_URI`, `FRONT_URL` (`http://localhost:5173` par défaut, où renvoyer après la connexion). Le secret Twitch n'y entre pas. La gateway refuse de démarrer si l'une manque.

Contrôleur `AuthController`, routes `@Public()`, documentées dans Swagger (tag `auth`) :

| Route                       | Effet                                                                                                                                                                                                                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /auth/twitch`          | Génère un `state` (32 octets aléatoires), le pose dans le cookie `hc_oauth_state` (`httpOnly`, `SameSite=Lax`, `Path=/auth/twitch`, 10 min), répond 302 vers `https://id.twitch.tv/oauth2/authorize?response_type=code&client_id&redirect_uri&scope=&state`                                                                                       |
| `GET /auth/twitch/callback` | Efface le cookie de state. `state` absent ou différent du cookie (comparaison à temps constant) → 302 `FRONT_URL?login=error`. Paramètre `error` de Twitch (refus) → 302 `FRONT_URL?login=cancelled`. Sinon `auth.login { code }` : session → cookie de refresh puis 302 `FRONT_URL` ; session nulle ou erreur NATS → 302 `FRONT_URL?login=error` |
| `POST /auth/refresh`        | Lit le cookie de refresh. Absent → 401. `auth.refresh` : session → nouveau cookie, 200 `{ accessToken, accessTokenExpiresAt, user }` ; nulle → efface le cookie, 401                                                                                                                                                                              |
| `POST /auth/logout`         | Lit le cookie ; s'il existe, `auth.logout`. Efface le cookie. 204 dans tous les cas                                                                                                                                                                                                                                                               |

Cookie de refresh : `hc_refresh`, `httpOnly`, `SameSite=Lax`, `Path=/auth`, `Max-Age` jusqu'à `refreshTokenExpiresAt`, `Secure` si `TWITCH_REDIRECT_URI` est en `https` (en local, `http://localhost`). Le token n'est jamais dans un corps de réponse ni dans un log.

CORS : `credentials: true` en plus des origines existantes, pour que le front envoie le cookie. `localhost:5173` et `localhost:3000` sont le même _site_ : un cookie `SameSite=Lax` part bien avec un `fetch(..., { credentials: 'include' })`.

CSRF : `SameSite=Lax` bloque le cookie sur un `POST` venu d'un autre site ; la réponse de `/auth/refresh` est en plus illisible hors des origines CORS. Pas de jeton CSRF en plus.

Lecture des cookies : `cookie-parser` (ou lecture manuelle de l'en-tête `Cookie`), au choix du builder.

Limite de débit : les routes `/auth` gardent la limite globale de #40 (100/min/IP/route).

Délai NATS : `NatsRequester` (#40) attend 3 s pour tous les sujets. `auth.login` fait deux appels à Twitch : `request()` prend un délai optionnel par appel, et le callback passe 10 s. Si la gateway abandonne quand même, `user-service` a pu créer une session jamais livrée : elle reste inutilisée et expire (sans conséquence ; le compte, lui, est bien créé). _(Choix du builder.)_

Déploiement : le cookie `SameSite=Lax` et l'absence de jeton CSRF supposent que le front et la gateway sont sur le **même site** (même domaine enregistrable : `localhost` en local, `hypeclip.example` et `api.hypeclip.example` en ligne). Sur deux sites différents, il faudrait un reverse proxy qui les serve sous une même origine. À écrire dans `docs/auth.md`. _(Choix du builder ; aucun déploiement n'est défini aujourd'hui.)_

### Front (`apps/front`, sur la base de #42, qui contient #36)

- `AuthProvider` (contexte React) : état `loading | anonymous | authenticated` avec `user` et l'access token **en mémoire seulement**.
- Au chargement : `POST /auth/refresh` (`credentials: 'include'`). 200 → `authenticated` ; 401 → `anonymous`.
- Renouvellement programmé une minute avant `accessTokenExpiresAt`, et une fois sur un 401 d'un appel API (puis on rejoue l'appel ; second échec → `anonymous`).
- Plusieurs onglets : chaque renouvellement passe sous un verrou `navigator.locks.request('hypeclip-auth-refresh', …)`. Les onglets partagent le cookie : le second onglet, servi après le premier, envoie déjà le nouveau token, et la détection de réutilisation ne se déclenche pas. Si `navigator.locks` manque, on renouvelle sans verrou.
- Le client API de #42 (`api/client.ts`) ajoute `Authorization: Bearer` quand un token est présent.
- `Layout` : le bouton devient un lien vers `${apiBaseUrl()}/auth/twitch` (navigation pleine page) quand `anonymous` ; quand `authenticated`, le nom affiché et un bouton « Se déconnecter » (`POST /auth/logout` puis `anonymous`). Pendant `loading`, le bouton est désactivé.
- Paramètre `?login=error` ou `?login=cancelled` au retour : message court, puis retiré de l'URL.
- Le faux back de #42 (`fake-api.ts`, `VITE_FAKE_API=true`) répond aussi aux routes `/auth`, pour développer le front sans back.

### Infra et docs (Eliott)

- `docker-compose.yml` : `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_REDIRECT_URI` à `user-service` ; `TWITCH_CLIENT_ID`, `TWITCH_REDIRECT_URI`, `FRONT_URL` à la gateway.
- `.env.example` : `TWITCH_REDIRECT_URI`, `FRONT_URL`, avec un commentaire sur l'URL à déclarer dans la console Twitch.
- `docs/auth.md` : flux de connexion, refresh tokens (rotation, famille, réutilisation), sujets NATS, variables ; retirer « renouvellement : US1 ».
- `docs/gateway.md` et `docs/front.md` : routes `/auth`, cookie, `AuthProvider` (PR 2).

## Livraison

Deux PR, sur la branche `feat/us1-twitch-login` puis une branche empilée :

1. **PR 1 (Eliott)** : contrats, `user-service`, infra, `docs/auth.md`, `docs/nats.md`. Base `develop`. Indépendante de #40 et #42. Relecteurs : César (`user-service`), William (`contracts`). Ne ferme pas #8.
2. **PR 2 (gateway + front, relue par César)** : sur PR 1 + #40 + #42. `Closes #8`. Brouillon tant que #40 et #42 ne sont pas mergées.

## Limites connues (acceptées)

- Si la réponse d'un renouvellement se perd et que le navigateur ne renvoie l'ancien token que plus de 30 s après, c'est une réutilisation : la famille est révoquée et l'utilisateur doit se reconnecter. Dans les 30 s (F5, onglets, timeout de la gateway), le délai de grâce le couvre.
- Pendant les 30 s de grâce, un voleur qui présenterait le token juste remplacé obtiendrait une session (prix accepté du délai de grâce, comme chez Auth0 ou Okta).
- Le rôle est lu dans l'access token : un changement de rôle s'applique au plus 15 min plus tard (sujet d'US2, déjà noté dans `docs/auth.md`).
- Pas de nettoyage des lignes expirées.

## Laissé au builder

- Format de `token_hash` (`bytea` ou hex), noms exacts des fichiers et des classes.
- `cookie-parser` ou lecture manuelle de l'en-tête `Cookie`.
- Réutiliser l'app Twitch du bot plutôt qu'en créer une seconde (choix du builder, réversible par configuration).
- Le texte exact des messages du front et leur style.
- Une durée de vie des refresh tokens de 30 jours (constante).
