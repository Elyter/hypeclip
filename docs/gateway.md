# Gateway

La gateway est le point d'entrée HTTP unique du front. Elle vérifie les JWT, limite le débit, puis relaie chaque requête vers le service concerné par une requête NATS. Elle ne possède aucune donnée et n'a pas de schéma Postgres.

```
front ──HTTP──▶ gateway ──NATS (requête/réponse)──▶ clip-service, user-service…
```

## Configuration

| Variable               | Défaut                  | Rôle                                                                                                                               |
| ---------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GATEWAY_PORT`         | `3000`                  | Port HTTP                                                                                                                          |
| `HOST`                 | `127.0.0.1`             | `0.0.0.0` dans un conteneur                                                                                                        |
| `NATS_URL`             | `nats://127.0.0.1:4222` | Serveur NATS                                                                                                                       |
| `JWT_PUBLIC_KEY`       | aucune                  | Clé(s) publique(s) RS256 de `user-service`, PEM ou PEM en base64 (`pnpm jwt:keys`), séparées par des virgules pendant une rotation |
| `GATEWAY_CORS_ORIGINS` | `http://localhost:5173` | Origines autorisées en CORS, séparées par des virgules                                                                             |

Pendant une rotation de clés, `JWT_PUBLIC_KEY=<nouvelle>,<ancienne>` : un token est vérifié avec la clé que désigne son `kid`.

Sans `JWT_PUBLIC_KEY`, la gateway démarre avec un avertissement : les routes publiques sont servies, les routes protégées répondent 401. Une clé fournie mais invalide (clé privée, RSA de moins de 2048 bits) empêche le démarrage.

## Routage

Chaque route HTTP correspond à une requête NATS dont le contrat est dans `@hypeclip/contracts` ([`nats.md`](nats.md)). La gateway valide la requête avant l'envoi et la réponse à la réception : un service ne peut pas faire passer au front une donnée hors contrat (par exemple une url de clip en `javascript:`).

| Route         | Accès                     | Sujet NATS  | Service        | Contenu                                   |
| ------------- | ------------------------- | ----------- | -------------- | ----------------------------------------- |
| `GET /clips`  | public                    | `clip.list` | `clip-service` | Une page du fil, global ou d'une chaîne   |
| `GET /me`     | tout utilisateur connecté | aucun       |                | Les claims du token : `{ sub, role }`     |
| `GET /health` | public, sans limite       | aucun       |                | Healthcheck de Compose, absent de Swagger |

### `GET /clips`

| Paramètre      | Défaut | Contenu                                                          |
| -------------- | ------ | ---------------------------------------------------------------- |
| `limit`        | `20`   | Nombre de clips, de 1 à 50                                       |
| `channelLogin` | aucun  | Login Twitch de la chaîne, en minuscules ; absent, le fil global |
| `cursor`       | aucun  | Le `nextCursor` de la page précédente ; absent, la 1re page      |

La réponse est `{ clips, nextCursor }`, du plus récent au plus ancien. `nextCursor` vaut `null` sur la dernière page. Le curseur est opaque : le front le renvoie tel quel, seul `clip-service` sait le lire.

Le fil est public : un visiteur voit les clips sans se connecter, comme sur Twitch. Le fil « Mes chaînes » (US10) demandera un token.

### Erreurs

| Code | Cause                                                                     |
| ---- | ------------------------------------------------------------------------- |
| 400  | Paramètre invalide, ou requête refusée par le service (`INVALID_REQUEST`) |
| 401  | Token manquant ou invalide sur une route protégée                         |
| 403  | Rôle insuffisant                                                          |
| 429  | Limite de débit atteinte                                                  |
| 502  | Le service a échoué, ou sa réponse ne respecte pas le contrat             |
| 503  | Aucun service abonné au sujet (service arrêté), ou NATS injoignable       |
| 504  | Le service n'a pas répondu en 3 s (abonné mais bloqué ou surchargé)       |

Les erreurs ont la forme habituelle de Nest : `{ statusCode, error, message }`, avec `issues` (le détail des champs) quand le service refuse la requête.

### Ajouter une route

1. Le contrat de la requête NATS dans `@hypeclip/contracts` (PR relue par William), et son traitement dans le service.
2. Un contrôleur dans la gateway, qui appelle `NatsRequester.request(sujet, payload)`. Les paramètres se déclarent avec un schéma zod, `@Query({ schema })` ou `@Body({ schema })` : le pipe global les valide (400 sinon) et Swagger les documente.
3. L'accès : `@Public()`, ou `@Roles(...)`, ou rien pour tout utilisateur connecté.
4. Une ligne dans le tableau ci-dessus.

## Authentification

Les access tokens sont signés en RS256 par `user-service` ([`auth.md`](auth.md)) ; la gateway n'a que la clé publique. Trois guards globaux passent sur chaque route, dans cet ordre :

1. `ThrottlerGuard` : la limite de débit, d'abord, pour qu'une rafale de tokens invalides soit freinée elle aussi.
2. `JwtAuthGuard` : vérifie `Authorization: Bearer <jwt>` et place les claims dans `request.user`, sinon 401. Une route `@Public()` passe sans token.
3. `RolesGuard` : compare le rôle du token aux rôles de `@Roles(...)`, sinon 403.

Les routes sont donc protégées par défaut : une route ajoutée sans décorateur demande un token.

La vérification choisit la clé d'après le `kid` du token (l'empreinte RFC 7638 de la clé publique), puis n'accepte que RS256, l'émetteur `hypeclip-user-service` et l'audience `hypeclip`. Elle refuse un token sans `kid` ou dont le `kid` ne correspond à aucune clé connue, un token expiré, signé par une autre clé, non signé (`alg: none`), signé en HS256 avec la clé publique comme secret, ou dont les claims ne respectent pas le schéma.

### En attendant `@hypeclip/auth`

`apps/gateway/src/auth/` reprend temporairement la vérification de `@hypeclip/auth` (PR #35), avec la même API : `JwtAuthGuard`, `RolesGuard`, `@Public()`, `@Roles()`, `@CurrentUser()`. Quand le package sera mergé, il suffira de remplacer les imports et de supprimer ce dossier, sauf `TokenVerifier`.

### WebSocket

Les guards ne lisent que la requête HTTP, y compris ceux de `@hypeclip/auth`. Comme ils sont globaux, Nest les applique aussi à un gateway WebSocket : là, ils refusent sans lire de token (`return false`), plutôt que d'échouer sur un socket. Le gateway WebSocket du temps réel (US9, `realtime.md` à venir) devra donc se marquer `@Public()` et vérifier le token lui-même, à la poignée de main, avec `TokenVerifier.verify(token)`. Il devra aussi sortir de la limite de débit HTTP (`@SkipThrottle()`), qui ne lit elle aussi que la requête HTTP. Ce service ne dépend d'aucun transport. Après la migration, il appellera `verifyAccessToken` de `@hypeclip/auth`.

## Swagger

La documentation est servie sur http://localhost:3000/docs, et le document OpenAPI sur `/docs-json`. Les schémas des paramètres et des réponses viennent des schémas zod (`@Query({ schema })`, `@ApiOkResponse({ standardSchema })`) : ils suivent les contrats sans être réécrits à la main. Le bouton « Authorize » accepte un access token pour essayer les routes protégées.

## Limite de débit

`@nestjs/throttler`, appliqué à toutes les routes sauf `/health` : **100 requêtes par minute, par adresse IP et par route**. Au-delà, la gateway répond 429 avec un en-tête `Retry-After`. Le compteur est par route : une page du front qui appelle plusieurs routes ne consomme pas un compteur commun.

Limites connues :

- **Compteurs en mémoire.** Ils sont propres à chaque réplica. La gateway n'en a qu'un aujourd'hui ; avec plusieurs réplicas, il faudra un stockage partagé dans Redis (une clé à ajouter dans `@hypeclip/redis-keys`).
- **Adresse IP de la connexion.** `trust proxy` est désactivé : derrière un reverse proxy, toutes les requêtes auraient l'adresse du proxy. L'activer alors pour ce proxy seulement, sinon un client pourrait choisir son adresse avec `X-Forwarded-For`.

## Développer et tester

```sh
pnpm stack                                   # NATS (et le reste de l'infrastructure)
pnpm --filter @hypeclip/gateway dev          # http://localhost:3000/docs
pnpm test --project back                     # tests unitaires et HTTP, sans réseau
```

Les tests HTTP (`app.spec.ts`) démarrent la gateway entière sur un port libre, avec un faux client NATS : ils couvrent le relais vers `clip.list`, la validation, les 401/403, la limite de débit, Swagger et le CORS. Les clés et les tokens de test sont générés à la volée (`src/testing/`, exclu du build).
