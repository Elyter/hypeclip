# Hypeclip

Clips Twitch créés automatiquement quand le chat s'enflamme, diffusés en direct dans un fil. Projet d'équipe (4 personnes) du module WebService, Ynov. Vue d'ensemble dans `README.md`, détail dans `docs/`.

Ce fichier est versionné et vaut pour chaque membre de l'équipe. « L'utilisateur » désigne la personne qui lance la session, quelle qu'elle soit. Ce qui est propre à une personne va dans son `CLAUDE.local.md`, jamais commité (l'ajouter à `.git/info/exclude`).

## Qui possède quoi

La source de vérité est `.github/CODEOWNERS` : pour chaque chemin, le premier login est le propriétaire, les suivants sont les relecteurs désignés. Login de l'utilisateur : `gh api user --jq .login` (comparer sans tenir compte de la casse).

- Chemins partagés par les quatre membres : `packages/contracts`, `packages/redis-keys`, `docs/adr/`, `docs/architecture.md`. Chacun peut les modifier dans sa propre PR.
- Le code d'un autre membre est un chemin dont le propriétaire dans CODEOWNERS n'est pas l'utilisateur. Ne pas le modifier sans le demander d'abord. Si une tâche de l'utilisateur en a besoin, le signaler et proposer une PR séparée relue par ce propriétaire.
- Docs : responsable de chaque fichier dans `docs/README.md`. Certains y sont listés mais pas encore écrits (`architecture.md`, `queues.md`, `gateway.md`, `realtime.md`) : les créer est une tâche à part entière, pas la mise à jour d'une doc existante.

## Tâches

Les tâches sont les issues GitHub du repo `Elyter/hypeclip`, avec leurs critères d'acceptation : `gh issue view <n>`. Celles de l'utilisateur : `gh issue list --assignee @me`. Une PR ferme son issue (`Closes #n`).

## Workflow Git

- `main` est évaluée, `develop` est la branche d'intégration et la base des PR.
- Une branche par ticket : `feat/us7-clip-create`, `fix/...`, `docs/...`.
- Conventional commits, en anglais, vérifiés par commitlint : `feat(clip): create clip from moment`. Scope = l'app ou le package.
- Toute modification passe par une PR relue par une autre personne, sans squash. Le titre de la PR suit le même format (il devient le commit de merge). Remplir `.github/pull_request_template.md`.
- Ne commit et ne push que si l'utilisateur le demande.
- Aucune mention de Claude ou d'un assistant IA dans les commits (pas de trailer `Co-Authored-By`), ni dans les titres et descriptions de PR (pas de ligne « Generated with »). Le commit de merge reprend le titre et la description de la PR.

## Stack et commandes

Monorepo pnpm (`apps/*`, `packages/*`), Node >= 22.22.3, TypeScript strict. Services en NestJS, front en React + Vite. NATS entre les services, Redis pour l'état partagé et BullMQ, Postgres (un schéma par service).

ORM : `docs/adr/0001-orm.md` propose Prisma 7, mais son statut est encore « proposé, à valider par William ». `user-service` l'utilise déjà (#35). Tant qu'elle n'est pas acceptée, ne brancher ni Prisma ni un autre ORM dans un autre service.

```sh
pnpm install
pnpm stack                               # infra locale : Postgres, Redis, NATS, Mailpit
pnpm --filter @hypeclip/<app> dev        # une app en local
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:coverage   # ce que lance la CI
```

Les packages du workspace doivent être compilés avant le lint, le typecheck et les tests des apps (les scripts racine le font via `build:packages`).

## Conventions de code

- Code, identifiants et commits en anglais. Commentaires, docs et textes de l'UI en français.
- Pas de `any` sans un `eslint-disable` commenté. Aucun warning ESLint (config partagée `packages/eslint`). Prettier : pas de point-virgule, guillemets simples, 100 colonnes.
- Tests à côté du code : `*.spec.ts` pour Nest et les packages, `*.test.tsx` pour le front, avec Vitest.
- Les payloads NATS se valident avec les schémas zod de `packages/contracts` (`encodeEvent` / `decodeEvent`), jamais à la main.
- Nouvelle route : documentée dans Swagger, protégée par le bon rôle (viewer, streamer, admin).
- Avant de dire qu'une tâche est finie : `pnpm format:check`, `pnpm lint`, `pnpm typecheck` et `pnpm test:coverage` passent.
