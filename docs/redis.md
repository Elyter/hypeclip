# Clés Redis

Toutes les clés sont construites par les fonctions de `@hypeclip/redis-keys`. Aucun service n'écrit une clé à la main. Chaque identifiant passé à une fonction est validé (`[A-Za-z0-9_-]`, 128 caractères au plus) : un login ou un jti venu de l'extérieur ne peut pas forger une autre clé.

Convention : `domaine:ressource[:identifiant]`, en minuscules. Les queues BullMQ gardent leur préfixe `bull` (`bullPrefix()`). Redis tourne avec `noeviction` : aucune clé n'est évincée, d'où des TTL explicites sur tout ce qui est temporaire.

| Fonction                               | Clé                                      | Type                   | TTL                     | Écrit par                        | Rôle                                                                                                               |
| -------------------------------------- | ---------------------------------------- | ---------------------- | ----------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `auth.revokedToken(jti)`               | `auth:revoked:<jti>`                     | string                 | durée restante du jeton | `user-service`                   | Jeton révoqué à la déconnexion.                                                                                    |
| `cache.watchedChannels()`              | `cache:channels:watched`                 | string (JSON)          | 60 s                    | `job-runner`                     | Copie des chaînes surveillées. Une chaîne retirée n'est plus écoutée au bout de 60 s au plus.                      |
| `channels.live()`                      | `channels:live`                          | set                    | aucun                   | `job-runner`                     | Identifiants des chaînes en live, mis à jour toutes les 60 s.                                                      |
| `channels.liveLogins()`                | `channels:live:logins`                   | hash                   | aucun                   | `job-runner`                     | Login de chaque chaîne en live (identifiant -> login), écrit avec `channels:live` : l'écoute du chat en a besoin.  |
| `clip.creationLock(momentId)`          | `clip:lock:<momentId>`                   | string                 | 90 s                    | `clip-service`                   | Verrou de création : un job rejoué ne crée pas de second clip.                                                     |
| `detection.bucket(channelId, seconde)` | `detection:bucket:<channelId>:<seconde>` | string (compteur)      | 120 s                   | `detection-service`              | Messages reçus par une chaîne pendant une seconde.                                                                 |
| `detection.baseline(channelId)`        | `detection:baseline:<channelId>`         | string (JSON)          | aucun                   | `detection-service`              | Messages par seconde en temps normal, nombre de mesures et départ : base de comparaison d'un pic (`detection.md`). |
| `detection.cooldown(channelId)`        | `detection:cooldown:<channelId>`         | string                 | 90 s                    | `detection-service`              | Posée à chaque moment par un script atomique : deux pics à moins de 90 s ne donnent qu'un moment (`detection.md`). |
| `detection.sensitivity(channelId)`     | `detection:sensitivity:<channelId>`      | string (nombre)        | aucun                   | `gateway` ou `detection-service` | Réglage du streamer, lu à chaque calcul, sans redémarrage.                                                         |
| `ingestion.lease(channelId)`           | `ingestion:lease:<channelId>`            | string (id d'instance) | 10 s                    | `ingestion-service`              | Instance qui écoute la chaîne. Renouvelée par son titulaire, reprise par une autre à l'expiration.                 |
| `ingestion.instance(instanceId)`       | `ingestion:instance:<instanceId>`        | string                 | 10 s                    | `ingestion-service`              | Signal de vie d'une instance.                                                                                      |
| `ingestion.instances()`                | `ingestion:instances`                    | set                    | aucun                   | `ingestion-service`              | Instances d'ingestion connues, pour répartir les chaînes équitablement.                                            |

Les durées sont dans `redisTtlSeconds`. Le bail (10 s) reste sous les 15 s de reprise exigées par US5 : une instance arrêtée perd ses chaînes au bout de 10 s, les autres les reprennent au tour suivant (toutes les 3 s), donc en 13 s au plus. Le détail de la coordination est dans `ingestion.md`.

`channels:live` et `channels:live:logins` doivent être écrits ensemble par le job-runner (US4), le hash avant le set : une chaîne du set sans login est ignorée par l'ingestion tant que son login manque.

## Ajouter une clé

1. Une fonction dans `packages/redis-keys/src/keys.ts`, avec `segment()` sur chaque identifiant.
2. Un TTL dans `ttl.ts` si la clé est temporaire.
3. Une ligne dans le tableau ci-dessus et un test dans `keys.test.ts`.
