# Création des clips

`clip-service` crée le clip Twitch de chaque moment fort et confirme sa création (US7). Il reçoit `moment.detected` de la détection et publie `clip.confirmed` ou `clip.failed` pour la gateway ([nats.md](nats.md)).

## Déroulé

```
detection-service ──moment.detected──▶ clip-service
                                          │ 1. enregistre le moment (pending)
                                          │ 2. ajoute le job clip-create (jobId = momentId)
                                          ▼
                                       worker BullMQ
                                          │ 3. verrou clip:lock:<momentId>
                                          │ 4. POST /helix/clips, clipId enregistré aussitôt
                                          │ 5. GET /helix/clips toutes les 5 s, 60 s au plus
                                          ▼
                              clip.confirmed  ou  clip.failed (failed | skipped)
```

- **Un moment, un clip.** Le moment est la clé de la table et l'identifiant du job. Un message `moment.detected` reçu deux fois ne crée ni second enregistrement ni second job.
- **Un job rejoué ne recrée pas de clip.** L'identifiant Twitch est enregistré dès que Twitch répond, avant d'attendre la confirmation. Un job repris après un arrêt ne fait que confirmer ce clip. Un moment déjà confirmé, en échec ou skipped est ignoré.
- **Un seul worker à la fois sur un moment** : le verrou Redis `clip:lock:<momentId>` (90 s, [redis.md](redis.md)) couvre le cas où BullMQ relance un job qu'il croit bloqué.
- **60 s pour confirmer**, comptées depuis la création chez Twitch, même si le job est repris entre-temps. Au-delà, le clip passe en `failed` avec la raison « Clip non confirmé par Twitch au bout de 60 s ».
- **Refus de Twitch** (403, par exemple clips désactivés sur la chaîne) : le moment passe en `skipped`, sans nouvel essai.
- **Panne passagère** (Twitch 429 ou 5xx, timeout, Postgres ou Redis) : BullMQ retente le job 5 fois (10, 20, 40, 80 s). Au dernier essai, le clip passe en `failed`.
- **Erreur définitive** (token du bot refusé, autre 4xx de Twitch) : `failed` tout de suite.

La raison publiée dans `clip.failed` est celle de Twitch ou un message générique. Le détail d'une erreur interne reste dans les logs.

## Schéma `clip`

Le schéma Postgres `clip` appartient à `clip-service` (rôle `clip_svc`). L'ORM est Prisma 7 ([ADR 0001](adr/0001-orm.md)).

Table `clips`, une ligne par moment :

| Colonne                       | Contenu                                                    |
| ----------------------------- | ---------------------------------------------------------- |
| `moment_id`                   | Clé : identifiant du moment                                |
| `channel_id`, `channel_login` | Chaîne du moment                                           |
| `detected_at`                 | Date du moment                                             |
| `status`                      | `pending`, `confirmed`, `failed` ou `skipped`              |
| `clip_id`                     | Identifiant Twitch du clip, unique, rempli dès la création |
| `requested_at`                | Création chez Twitch : départ des 60 s                     |
| `url`, `confirmed_at`         | Remplis à la confirmation                                  |
| `reason`                      | Raison d'un `failed` ou d'un `skipped`                     |

Deux index servent le fil des clips (`clip.list`) : les clips confirmés du plus récent au plus ancien, globalement ou par chaîne.

Les migrations tournent dans le service Compose `clip-service-migrate`, avant `clip-service`. Après une modification de `prisma/schema.prisma` :

```sh
cd apps/clip-service
export DATABASE_URL="postgresql://clip_svc:<CLIP_DB_PASSWORD>@localhost:5432/hypeclip?schema=clip"
export SHADOW_DATABASE_URL="postgresql://clip_svc:<CLIP_DB_PASSWORD>@localhost:5432/clip_shadow"
pnpm exec prisma migrate dev --name <nom>
```

## Configuration

| Variable                   | Valeur                                                                 |
| -------------------------- | ---------------------------------------------------------------------- |
| `DATABASE_URL`             | Connexion du rôle `clip_svc`, avec `?schema=clip`                      |
| `REDIS_URL`                | Redis, avec son mot de passe (verrous et queue BullMQ)                 |
| `NATS_URL`                 | `nats://nats:4222` (par défaut `nats://127.0.0.1:4222`)                |
| `CLIP_SERVICE_PORT`        | `3040`                                                                 |
| `TWITCH_BOT_CLIENT_ID`     | Identifiant de l'app Twitch du bot                                     |
| `TWITCH_BOT_CLIENT_SECRET` | Secret de l'app Twitch du bot                                          |
| `TWITCH_BOT_REFRESH_TOKEN` | Refresh token du compte qui crée les clips, avec le scope `clips:edit` |

Le service refuse de démarrer s'il en manque une. Le message nomme la variable, jamais sa valeur.

**L'app Twitch du bot est distincte de celle de la connexion** (US1) : le secret de l'app de connexion ne quitte pas `user-service` ([auth.md](auth.md)). Pour obtenir le refresh token du bot, avec la [Twitch CLI](https://dev.twitch.tv/docs/cli/) :

```sh
twitch configure                    # Client ID et secret de l'app du bot
twitch token -u -s clips:edit       # se connecter avec le compte qui créera les clips
```

Le token d'accès est renouvelé automatiquement à partir du refresh token (`@hypeclip/twitch`). Si Twitch change le refresh token, le nouveau ne vit qu'en mémoire : un avertissement demande de mettre à jour `TWITCH_BOT_REFRESH_TOKEN`.

## Tests

```sh
pnpm test --project back   # ClipCreator, consommateur, configuration et module, sans réseau ni base
```

Twitch, Postgres, Redis et l'horloge sont remplacés par des faux : les 60 s de confirmation passent sans attendre.
