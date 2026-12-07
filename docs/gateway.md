# Gateway

La gateway est le point d'entrée HTTP unique du front. Elle vérifie les JWT, limite le débit, puis relaie chaque requête vers le service concerné par une requête NATS. Elle ne possède aucune donnée et n'a pas de schéma Postgres.

```
front ──HTTP──▶ gateway ──NATS (requête/réponse)──▶ clip-service, user-service…
```

## Configuration

| Variable               | Défaut                   | Rôle                                                                                                                                      |
| ---------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GATEWAY_PORT`         | `3000`                   | Port HTTP                                                                                                                                 |
| `HOST`                 | `127.0.0.1`              | `0.0.0.0` dans un conteneur                                                                                                               |
| `NATS_URL`             | `nats://127.0.0.1:4222`  | Serveur NATS                                                                                                                              |
| `JWT_PUBLIC_KEY`       | obligatoire              | Clé(s) publique(s) RS256 de `user-service`, PEM ou PEM en base64 (`pnpm jwt:keys`), séparées par des virgules pendant une rotation        |
| `GATEWAY_CORS_ORIGINS` | origine de `FRONT_URL`   | Origines autorisées en CORS, séparées par des virgules. Doit contenir l'origine de `FRONT_URL`                                            |
| `GATEWAY_SWAGGER`      | voir [Swagger](#swagger) | `true` ou `false` : sert Swagger sur `/docs` et `/docs-json`                                                                              |
| `TWITCH_CLIENT_ID`     | obligatoire              | Identifiant public de l'app Twitch, pour la redirection vers Twitch ; le secret n'entre jamais dans la gateway                            |
| `TWITCH_REDIRECT_URI`  | obligatoire              | Le callback, `http://localhost:3000/auth/twitch/callback` en local, déclaré dans la console Twitch. En `https`, les cookies sont `Secure` |
| `FRONT_URL`            | `http://localhost:5173`  | Où renvoyer le visiteur après la connexion                                                                                                |

Pendant une rotation de clés, `JWT_PUBLIC_KEY=<nouvelle>,<ancienne>` : un token est vérifié avec la clé que désigne son `kid`.

La gateway refuse de démarrer si `JWT_PUBLIC_KEY` manque ou contient une clé invalide (clé privée, RSA de moins de 2048 bits), si `TWITCH_CLIENT_ID` ou `TWITCH_REDIRECT_URI` manque, si `TWITCH_REDIRECT_URI` ou `FRONT_URL` n'est pas une URL http(s), ou si `GATEWAY_CORS_ORIGINS` ne contient pas l'origine de `FRONT_URL` (le front ne pourrait pas renouveler la session juste après la connexion). `pnpm jwt:keys` la crée dans `.env` ; `pnpm stack:dev` le fait s'il le faut (voir [`auth.md`](auth.md)).

## Routage

Chaque route HTTP correspond à une requête NATS dont le contrat est dans `@hypeclip/contracts` ([`nats.md`](nats.md)). La gateway valide la requête avant l'envoi et la réponse à la réception : un service ne peut pas faire passer au front une donnée hors contrat (par exemple une url de clip en `javascript:`).

| Route                       | Accès                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Sujet NATS  | Service        | Contenu                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------- | -------------------------------------------------------------- |
| `GET /clips`                | public                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `clip.list` | `clip-service` | Une page du fil, global ou d'une chaîne                        |
| `GET /me`                   | tout utilisateur connecté                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | aucun       |                | Les claims du token : `{ sub, role }`                          |
| `GET /auth/twitch`          | public                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | aucun       |                | Redirige vers Twitch, voir [Connexion](#connexion-avec-twitch) |
| `GET /auth/twitch/callback` | Efface le cookie de state. `state` absent ou différent du cookie (comparé en temps constant) : retour à `FRONT_URL?login=error`. Refus sur Twitch : `?login=cancelled`. Sinon `auth.login { code }`, avec 10 s de délai (deux appels à Twitch) : cookie `hc_refresh` puis retour à `FRONT_URL`. Session nulle ou erreur : `?login=error`. Chaque refus est journalisé en `warn`, sans le code ni le state. Si le navigateur avait déjà un `hc_refresh`, son ancienne session est révoquée au mieux (`auth.logout`, sans retarder la redirection). Limité à 10 requêtes par minute et par IP. |
| `POST /auth/refresh`        | Origine refusée : 403. Cookie absent ou hors format : 401. Sinon `auth.refresh` : 200 `{ accessToken, accessTokenExpiresAt, user }` (`authAccessSchema`, sans le refresh token) et nouveau cookie ; session nulle : 401 et cookie effacé.                                                                                                                                                                                                                                                                                                                                                    |
| `POST /auth/logout`         | Origine refusée : 403. Efface le cookie, puis `auth.logout` s'il y en avait un. 204, ou l'erreur de `user-service` (le cookie est effacé quand même).                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET /health`               | public, sans limite                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | aucun       |                | Healthcheck de Compose, absent de Swagger                      |

### `GET /clips`

| Paramètre      | Défaut | Contenu                                                          |
| -------------- | ------ | ---------------------------------------------------------------- |
| `limit`        | `20`   | Nombre de clips, de 1 à 50                                       |
| `channelLogin` | aucun  | Login Twitch de la chaîne, en minuscules ; absent, le fil global |
| `cursor`       | aucun  | Le `nextCursor` de la page précédente ; absent, la 1re page      |

Un paramètre vide (`?channelLogin=`, `?cursor=`) compte comme absent : un champ de formulaire laissé vide donne le fil global, pas un 400.

La réponse est `{ clips, nextCursor }`, du plus récent au plus ancien. `nextCursor` vaut `null` sur la dernière page. Le curseur est opaque : le front le renvoie tel quel, seul `clip-service` sait le lire.

Le fil est public : un visiteur voit les clips sans se connecter, comme sur Twitch. Le fil « Mes chaînes » (US10) demandera un token.

### Connexion avec Twitch

Le flux complet et les refresh tokens sont décrits dans [`auth.md`](auth.md#connexion-avec-twitch). Côté gateway :

| Route                       | Effet                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /auth/twitch`          | Tire un `state` aléatoire (32 octets), le pose dans le cookie `hc_oauth_state` (10 min, `Path=/auth/twitch`) et redirige (302) vers `id.twitch.tv/oauth2/authorize`, sans scope. À ouvrir en navigation pleine page, pas en `fetch`.                                                                                                      |
| `GET /auth/twitch/callback` | Efface le cookie de state. `state` absent ou différent du cookie (comparé en temps constant) : retour à `FRONT_URL?login=error`. Refus sur Twitch : `?login=cancelled`. Sinon `auth.login { code }`, avec 10 s de délai (deux appels à Twitch) : cookie `hc_refresh` puis retour à `FRONT_URL`. Session nulle ou erreur : `?login=error`. |
| `POST /auth/refresh`        | Cookie absent ou hors format : 401. Sinon `auth.refresh` : 200 `{ accessToken, accessTokenExpiresAt, user }` (`authAccessSchema`, sans le refresh token) et nouveau cookie ; session nulle : 401 et cookie effacé.                                                                                                                        |
| `POST /auth/logout`         | Efface le cookie, puis `auth.logout` s'il y en avait un. 204, ou l'erreur de `user-service` (le cookie est effacé quand même).                                                                                                                                                                                                            |

Le cookie `hc_refresh` est `HttpOnly`, `SameSite=Lax`, `Path=/auth`, et dure jusqu'à l'expiration du refresh token. Il est `Secure` quand `TWITCH_REDIRECT_URI` est en `https`. Le front l'envoie avec `fetch(..., { credentials: 'include' })` : le CORS de la gateway autorise donc les credentials pour les origines de `GATEWAY_CORS_ORIGINS`.

Pas de jeton CSRF en plus : `SameSite=Lax` bloque le cookie sur un `POST` venu d'un autre site, et la réponse de `/auth/refresh` n'est lisible que depuis une origine CORS autorisée. `SameSite=Lax` n'arrête pas une autre origine du même site (un autre port de `localhost`, un autre sous-domaine) : la gateway refuse donc (403) un `POST /auth/*` dont l'en-tête `Origin` n'est ni dans `GATEWAY_CORS_ORIGINS` ni la gateway elle-même (Swagger). Une requête sans `Origin` (curl) passe. Cela suppose que le front et la gateway sont sur le **même site** (même domaine enregistrable), voir [`auth.md`](auth.md#même-site-pour-le-front-et-la-gateway).

Aucun token n'apparaît dans une URL ni dans un log : après le callback, le front obtient son access token par `POST /auth/refresh`.

`NatsRequester.request(sujet, payload, { timeoutMs })` accepte un délai propre à la requête ; sans option, 3 s.

### Erreurs

| Code | Cause                                                                     |
| ---- | ------------------------------------------------------------------------- |
| 400  | Paramètre invalide, ou requête refusée par le service (`INVALID_REQUEST`) |
| 401  | Token manquant ou invalide sur une route protégée                         |
| 403  | Rôle insuffisant, ou `POST /auth/*` depuis une origine non autorisée      |
| 429  | Limite de débit atteinte                                                  |
| 500  | La gateway a construit une requête NATS hors contrat (bug de la gateway)  |
| 502  | Le service a échoué, ou sa réponse ne respecte pas le contrat             |
| 503  | Aucun service abonné, NATS injoignable, ou connexion NATS perdue          |
| 504  | Le service n'a pas répondu en 3 s (abonné mais bloqué ou surchargé)       |

Les erreurs ont la forme habituelle de Nest : `{ statusCode, error, message }`.

- Paramètre invalide : `message` est la liste des champs refusés, par exemple `["limit: Too big: expected number to be <=50"]`.
- Requête refusée par le service : `message: "Requête refusée"` et `issues`, une liste de `{ message, path }`. La gateway ne garde que ces deux clés de chaque erreur du service : aucun autre détail interne n'atteint le front.
- 500 : la requête n'est pas envoyée ; le log de la gateway donne le sujet et les champs hors contrat.

Le 503 est immédiat, sans attendre les 3 s : la gateway suit l'état de la connexion NATS (`ClientProxy.status`). Pendant une reconnexion, elle répond 503 sans envoyer ; une requête en attente quand la connexion se perd reçoit 503 aussitôt. Reste un cas en 504 : une connexion coupée sans que le client NATS le sache encore (réseau muet, pas de fermeture TCP), le temps que ses pings le détectent.

### Ajouter une route

1. Le contrat de la requête NATS dans `@hypeclip/contracts` (PR relue par William), et son traitement dans le service.
2. Un contrôleur dans la gateway, qui appelle `NatsRequester.request(sujet, payload)`. Les paramètres se déclarent avec un schéma zod, `@Query({ schema })` ou `@Body({ schema })` : le pipe global les valide (400 sinon) et Swagger les documente.
3. L'accès : `@Public()`, ou `@Roles(...)`, ou rien pour tout utilisateur connecté.
4. Une ligne dans le tableau ci-dessus.

## Authentification

Les access tokens sont signés en RS256 par `user-service` ([`auth.md`](auth.md)) ; la gateway n'a que la clé publique. Elle les vérifie avec `@hypeclip/auth` : `AuthModule.forRoot({ publicKeys })`, et ses guards appliqués globalement. Trois guards passent sur chaque route, dans cet ordre :

1. `ThrottlerGuard` : la limite de débit, d'abord, pour qu'une rafale de tokens invalides soit freinée elle aussi.
2. `JwtAuthGuard` : vérifie `Authorization: Bearer <jwt>` et place les claims dans `request.user`, sinon 401. Une route `@Public()` passe sans token.
3. `RolesGuard` : compare le rôle du token aux rôles de `@Roles(...)`, sinon 403.

Les routes sont donc protégées par défaut : une route ajoutée sans décorateur demande un token.

La vérification choisit la clé d'après le `kid` du token (l'empreinte RFC 7638 de la clé publique), puis n'accepte que RS256, l'émetteur `hypeclip-user-service` et l'audience `hypeclip`. Elle refuse un token sans `kid` ou dont le `kid` ne correspond à aucune clé connue, un token expiré, signé par une autre clé, non signé (`alg: none`), signé en HS256 avec la clé publique comme secret, ou dont les claims ne respectent pas le schéma.

### WebSocket

Les guards de `@hypeclip/auth` ne lisent que la requête HTTP. Comme ils sont globaux, Nest les applique aussi à un gateway WebSocket : là, ils refusent sans lire de token (`return false`), plutôt que d'échouer sur un socket. Le gateway WebSocket du temps réel (US9, `realtime.md` à venir) devra donc :

- se marquer `@Public()` et vérifier le token lui-même, à la poignée de main : `verifyAccessToken(token, publicKeys)` de `@hypeclip/auth`, avec les clés injectées par `@Inject(AUTH_OPTIONS)` ;
- sortir de la limite de débit HTTP (`@SkipThrottle()`), qui ne lit elle aussi que la requête HTTP.

## Swagger

La documentation est servie sur http://localhost:3000/docs, et le document OpenAPI sur `/docs-json`, sans token ni limite de débit. `GATEWAY_SWAGGER` décide s'ils sont servis : par défaut oui hors production, non quand `NODE_ENV=production`. L'image Docker fixe `NODE_ENV=production` : avec `pnpm stack:dev` ou la démo, il faut `GATEWAY_SWAGGER=true` dans l'environnement de la gateway pour voir Swagger. Une autre valeur que `true` ou `false` empêche la gateway de démarrer. Les schémas des paramètres et des réponses viennent des schémas zod (`@Query({ schema })`, `@ApiOkResponse({ standardSchema })`) : ils suivent les contrats sans être réécrits à la main. Le bouton « Authorize » accepte un access token pour essayer les routes protégées.

## Limite de débit

`@nestjs/throttler`, appliqué à toutes les routes sauf `/health` : **100 requêtes par minute, par adresse IP et par route** (10 pour `GET /auth/twitch/callback`, dont chaque appel peut coûter deux appels à Twitch). Au-delà, la gateway répond 429 avec un en-tête `Retry-After`, exposé en CORS (`Access-Control-Expose-Headers`) pour que le front puisse le lire. Le compteur est par route : une page du front qui appelle plusieurs routes ne consomme pas un compteur commun.

Limites connues :

- **Compteurs en mémoire.** Ils sont propres à chaque réplica. La gateway n'en a qu'un aujourd'hui ; avec plusieurs réplicas, il faudra un stockage partagé dans Redis (une clé à ajouter dans `@hypeclip/redis-keys`).
- **Adresse IP de la connexion.** `trust proxy` est désactivé : derrière un reverse proxy, toutes les requêtes auraient l'adresse du proxy. L'activer alors pour ce proxy seulement, sinon un client pourrait choisir son adresse avec `X-Forwarded-For`.
- **Docker Compose.** La gateway y est publiée sur `127.0.0.1:3000` : les requêtes passent par docker-proxy et semblent toutes venir de l'IP du pont Docker. Tous les clients partagent donc un seul compteur de 100 requêtes par minute et par route. Sans gêne en local ; pour une démo à plusieurs, ou en production, placer un reverse proxy devant et activer `trust proxy` pour lui (point précédent).

## Développer et tester

```sh
pnpm stack                                   # NATS (et le reste de l'infrastructure)
pnpm jwt:keys                                # une fois : les clés JWT dans .env
export JWT_PUBLIC_KEY="$(grep '^JWT_PUBLIC_KEY=' .env | cut -d= -f2-)"
pnpm --filter @hypeclip/gateway dev          # http://localhost:3000/docs
pnpm test --project back                     # tests unitaires et HTTP, sans réseau
```

Les tests HTTP (`app.spec.ts`) démarrent la gateway entière sur un port libre, avec un faux client NATS : ils couvrent le relais vers `clip.list`, la validation, les 401/403 dans l'application, la limite de débit, Swagger et le CORS. Les clés sont générées à la volée et les tokens signés avec `signAccessToken` de `@hypeclip/auth` (`src/testing/`, exclu du build). Le détail de la vérification des tokens (`kid`, algorithmes, claims) est testé dans `packages/auth`.
