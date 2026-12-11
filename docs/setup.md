# Installation et lancement

## Prérequis

- Docker avec Compose v2 (`docker compose version`)
- Node.js 22.22.3 ou plus récent, et pnpm via Corepack (`corepack enable`) : la version est fixée dans `packageManager`

## Démarrer l'environnement local

```sh
cp .env.example .env
docker compose up -d --wait
```

`--wait` rend la main quand tous les conteneurs sont sains. Au premier lancement, Postgres exécute `infra/postgres/init/` (schémas et rôles).

Les profils `dev` et `demo` lancent `clip-service`, qui refuse de démarrer sans l'app Twitch du bot : remplir `TWITCH_BOT_CLIENT_ID`, `TWITCH_BOT_CLIENT_SECRET` et `TWITCH_BOT_REFRESH_TOKEN` dans `.env` ([clips.md](clips.md#configuration)), sinon `--wait` échoue sur `clip-service`.

Trois façons de lancer, du plus léger au plus complet (raccourcis `pnpm` entre parenthèses) :

```sh
docker compose up -d --wait                                     # infrastructure seule (pnpm stack)
docker compose --profile dev up -d --wait --build               # + les services, un réplica chacun (pnpm stack:dev)
docker compose -f docker-compose.yml -f docker-compose.demo.yml \
  --profile demo up -d --wait --build                           # + réplicas et monitoring (pnpm stack:demo)
```

Pour développer un service, le plus pratique reste l'infrastructure seule dans Docker et le service en local avec `pnpm --filter @hypeclip/<app> dev` (rechargement à chaud). Les profils `dev` et `demo` servent à vérifier l'ensemble tel qu'il sera déployé. `--build` reconstruit les images après une modification du code.

Le front n'est pas dans Compose : `pnpm --filter @hypeclip/front dev`, puis http://localhost:5173.

## Services

Tous les ports sont liés à `127.0.0.1` et se changent dans `.env`.

| Service         | Image                     | Adresse depuis la machine                              | Adresse entre conteneurs | Rôle                                                   |
| --------------- | ------------------------- | ------------------------------------------------------ | ------------------------ | ------------------------------------------------------ |
| Postgres        | `postgres:18-alpine`      | `localhost:5432`                                       | `postgres:5432`          | Données des services, un schéma par service            |
| Redis           | `redis:8.8-alpine`        | `localhost:6379`                                       | `redis:6379`             | État partagé, queues BullMQ (mot de passe obligatoire) |
| NATS            | `nats:2.15-alpine`        | `localhost:4222`                                       | `nats:4222`              | Messages entre services, JetStream activé              |
| NATS monitoring |                           | http://localhost:8222                                  | `nats:8222`              | `/healthz`, `/varz`, `/jsz`                            |
| Mailpit         | `axllent/mailpit:v1.34`   | SMTP `localhost:1025`, interface http://localhost:8025 | `mailpit:1025`           | Capture les mails envoyés en local                     |
| Prometheus      | `prom/prometheus:v3.16.0` | http://localhost:9090                                  | `prometheus:9090`        | Profil `demo`                                          |
| Grafana         | `grafana/grafana:13.3`    | http://localhost:3001                                  | `grafana:3000`           | Profil `demo`, identifiants dans `.env`                |

Services applicatifs, profils `dev` et `demo` :

| Service             | Adresse depuis la machine | Adresse entre conteneurs        | Schéma Postgres |
| ------------------- | ------------------------- | ------------------------------- | --------------- |
| `gateway`           | http://localhost:3000     | `http://gateway:3000`           |                 |
| `user-service`      | non exposé                | `http://user-service:3010`      | `identity`      |
| `ingestion-service` | non exposé                | `http://ingestion-service:3020` | `ingestion`     |
| `detection-service` | non exposé                | `http://detection-service:3030` | `detection`     |
| `clip-service`      | non exposé                | `http://clip-service:3040`      | `clip`          |
| `job-runner`        | non exposé                | `http://job-runner:3050`        | `jobs`          |

Chacun répond sur `/health`, utilisé par le healthcheck de Compose. Avec plusieurs réplicas, `http://<service>:<port>` est réparti entre eux par le DNS de Compose.

## Profils

| Commande          | Ce qui démarre                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm stack`      | L'infrastructure : Postgres, Redis, NATS, Mailpit                                                                      |
| `pnpm stack:dev`  | Les clés JWT si elles manquent, l'infrastructure, les migrations, puis les services applicatifs avec un réplica chacun |
| `pnpm stack:demo` | Comme `dev`, avec plusieurs réplicas par service (sauf la gateway), Prometheus et Grafana                              |
| `pnpm stack:down` | Arrête tout, quel que soit le profil, en gardant les données                                                           |

Avant de démarrer un service qui a un schéma, un service ponctuel `<service>-migrate` applique ses migrations puis s'arrête (pour l'instant `user-service-migrate`) : elles tournent une seule fois, quel que soit le nombre de réplicas. Il utilise l'étape de build de l'image, qui contient la CLI Prisma.

Un profil Compose choisit des services, pas un nombre de réplicas. Les réplicas du profil `demo` sont donc dans `docker-compose.demo.yml`, passé en plus du fichier principal : 3 pour `ingestion-service` (un seul listener par chaîne, à coordonner entre instances), 2 pour les autres. La gateway reste à un réplica, car elle publie un port fixe sur la machine.

### Image des services

Un seul `Dockerfile` à la racine sert à toutes les apps Nest, choisies par l'argument `APP` :

```sh
docker build --build-arg APP=user-service -t hypeclip-user-service .
```

Il installe l'app et les packages du workspace dont elle dépend (`--filter @hypeclip/<app>...`), les compile, puis `pnpm deploy --prod` produit une copie autonome avec les seules dépendances de prod. L'image finale tourne en utilisateur `node` et écoute sur `0.0.0.0` (`HOST`).

### Variables reçues par les services

Chaque service reçoit uniquement ce dont il a besoin, défini dans `docker-compose.yml`, et jamais tout le `.env` : le mot de passe superutilisateur de Postgres et ceux des autres rôles n'entrent dans aucun conteneur applicatif.

| Variable                 | Services                  | Exemple                                                                         |
| ------------------------ | ------------------------- | ------------------------------------------------------------------------------- |
| `<SERVICE>_PORT`         | tous                      | `USER_SERVICE_PORT=3010`, fixe dans le conteneur                                |
| `DATABASE_URL`           | ceux qui ont un schéma    | `postgresql://identity_svc:identity-dev@postgres:5432/hypeclip?schema=identity` |
| `JWT_PRIVATE_KEY`        | `user-service`            | clé privée RS256, générée par `pnpm jwt:keys` ([`auth.md`](auth.md))            |
| `JWT_PUBLIC_KEY`         | `gateway`                 | clé publique RS256, générée par `pnpm jwt:keys`                                 |
| `TWITCH_CLIENT_ID`       | `user-service`, `gateway` | identifiant de l'app Twitch ([`auth.md`](auth.md#connexion-avec-twitch))        |
| `TWITCH_CLIENT_SECRET`   | `user-service`            | secret de l'app Twitch, jamais transmis à la gateway                            |
| `TWITCH_REDIRECT_URI`    | `user-service`, `gateway` | `http://localhost:3000/auth/twitch/callback`, déclarée dans la console Twitch   |
| `FRONT_URL`              | `gateway`                 | `http://localhost:5173`, où revenir après la connexion                          |
| `NATS_URL`               | tous                      | `nats://nats:4222`                                                              |
| `REDIS_URL`              | tous                      | `redis://:redis-dev@redis:6379`                                                 |
| `SMTP_HOST`, `SMTP_PORT` | `job-runner`              | `mailpit`, `1025`                                                               |

En local hors Docker, les mêmes noms s'utilisent avec `localhost` à la place du nom du conteneur.

### Ajouter un service applicatif

Le service reprend le socle commun `x-app` (profils `dev` et `demo`, démarrage après l'infrastructure saine), passe son nom d'app à l'image et déclare ses variables et son healthcheck :

```yaml
mon-service:
  <<: *app
  build: { context: ., args: { APP: mon-service } }
  environment:
    MON_SERVICE_PORT: 3060
    NATS_URL: *nats-url
  healthcheck:
    test: [CMD, wget, -qO-, http://127.0.0.1:3060/health]
    interval: 10s
    timeout: 3s
    retries: 10
```

Pas de `ports:` : un service répliqué ne publie pas de port fixe sur la machine, sinon les réplicas se disputent le port. Ajouter aussi son nombre de réplicas dans `docker-compose.demo.yml`.

## Postgres : un schéma par service

Le script `infra/postgres/init/01-schemas.sh` crée un schéma par service, ainsi qu'un rôle `<schéma>_svc` qui en est propriétaire :

| Schéma      | Rôle            | Service             |
| ----------- | --------------- | ------------------- |
| `identity`  | `identity_svc`  | `user-service`      |
| `ingestion` | `ingestion_svc` | `ingestion-service` |
| `detection` | `detection_svc` | `detection-service` |
| `clip`      | `clip_svc`      | `clip-service`      |
| `jobs`      | `jobs_svc`      | `job-runner`        |

Un rôle crée ses tables (migrations) dans son schéma, qui est aussi son `search_path`. Les autres schémas lui sont interdits, `public` compris. Chaque service se connecte donc avec son propre rôle, jamais avec le superutilisateur :

```
postgresql://identity_svc:${IDENTITY_DB_PASSWORD}@postgres:5432/hypeclip
```

Chaque rôle possède aussi une base vide `<schéma>_shadow`, dont `prisma migrate dev` a besoin pour calculer une nouvelle migration (voir [`auth.md`](auth.md#migrations)). Elle ne sert qu'en développement local.

L'URL donnée à Prisma précise le schéma (`?schema=identity`) : sans lui, Prisma travaille dans `public`, interdit aux rôles.

Pour ajouter un schéma : une ligne `create_schema` dans le script, une variable `<SCHÉMA>_DB_PASSWORD` dans `.env.example` et `docker-compose.yml`, puis une réinitialisation.

## Commandes utiles

```sh
docker compose ps                           # état et santé des conteneurs
docker compose logs -f postgres             # logs d'un service
docker compose exec postgres psql -U hypeclip -d hypeclip
docker compose exec redis redis-cli -a redis-dev --no-auth-warning
docker compose logs -f ingestion-service    # logs de tous les réplicas d'un service
docker compose --profile '*' down           # tout arrêter en gardant les données (pnpm stack:down)
docker compose --profile '*' down -v        # tout supprimer, l'init sera rejouée au prochain lancement
```

## Commits, tests et CI

`pnpm install` à la racine installe aussi le hook git `commit-msg` (husky) : un message hors [conventional commits](https://www.conventionalcommits.org/fr/) est refusé. Les règles sont celles de `@commitlint/config-conventional`, dans `commitlint.config.mjs`.

```sh
pnpm lint            # ESLint dans chaque app
pnpm typecheck       # tsc --noEmit dans chaque app
pnpm test            # Vitest, tous les projets
pnpm test:coverage   # idem, avec le rapport dans coverage/ (ouvrir coverage/index.html)
pnpm test:watch      # mode watch
pnpm test --project back   # seulement les apps Nest et les packages
```

Les tests vivent à côté du code : `*.spec.ts` pour les apps Nest et les packages, `*.test.tsx` pour le front. `nest build` les exclut grâce au `tsconfig.build.json` de chaque app.

Sur chaque PR vers `develop` ou `main`, la CI (`.github/workflows/`) lance deux checks, tous deux obligatoires pour merger :

- `checks` : Prettier, lint, typecheck, tests avec couverture (Node 22.22.3). Le rapport est téléchargeable dans l'onglet Actions du run (artefact `coverage`) et résumé dans la page du run.
- `commitlint` : le titre de la PR, qui devient le message du commit de merge, et chaque commit de la PR.

## Problèmes fréquents

- **Un port est déjà pris** : changer la variable `*_PORT` correspondante dans `.env`.
- **Le script d'init ne s'exécute pas** : il ne tourne que sur un volume vide. Après une modification, lancer `docker compose --profile '*' down -v`.
- **Un service tourne avec un ancien code** : relancer avec `--build` (les raccourcis `pnpm stack:dev` et `stack:demo` le font déjà).
- **Le port 3000 est pris par une gateway lancée avec `pnpm dev`** : arrêter l'une des deux, ou changer `GATEWAY_PORT` dans `.env`.
- **`JWT_PRIVATE_KEY manquante`** dans les logs de `user-service` : lancer `pnpm jwt:keys`, puis relancer le profil.
- **`TWITCH_CLIENT_ID manquante`** (ou `TWITCH_CLIENT_SECRET`, `TWITCH_REDIRECT_URI`) dans les logs de `user-service` : renseigner l'app Twitch dans `.env` (voir [`auth.md`](auth.md#connexion-avec-twitch)), puis relancer le profil.
- **`required variable ... is missing`** : le fichier `.env` manque ou est incomplet. Le recopier depuis `.env.example`.
- **Le hook `commit-msg` ne se déclenche pas** : relancer `pnpm install` à la racine, qui exécute `husky` et règle `core.hooksPath`.
- **Le check `commitlint` est rouge** : corriger le titre de la PR suffit, la vérification est relancée. Pour un commit, le réécrire (`git commit --amend` ou `git rebase`) puis pousser.
