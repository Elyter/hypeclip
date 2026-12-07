# Hypeclip

Clips Twitch créés automatiquement quand le chat s'enflamme, diffusés en direct dans un fil. Projet d'équipe (4 personnes) du module WebService, Ynov. Vue d'ensemble dans `README.md`, détail dans `docs/`.

## Qui possède quoi

César (utilisateur de cette session) est Product Owner et référent UX/UI : il possède `apps/front` et `apps/gateway`, ainsi que `docs/gateway.md` et `docs/realtime.md`.

Les autres parties appartiennent à d'autres membres (voir `.github/CODEOWNERS` et le tableau du README) :

- William : `ingestion-service`, `detection-service`, `packages/contracts`, `packages/redis-keys`, `docs/adr/`
- Raph : `clip-service`, `job-runner`, `packages/twitch`
- Eliott : `user-service`, `packages/auth`, CI/CD, `infra/`, `docker-compose*.yml`, `Dockerfile`

Ne pas modifier le code d'un autre membre sans le demander d'abord. Si une tâche de César a besoin d'un changement chez quelqu'un d'autre (ex. un nouveau sujet dans `packages/contracts`), le signaler et proposer de le faire dans une PR séparée relue par le propriétaire.

## Tâches

Les tâches sont les issues GitHub du repo `Elyter/hypeclip`, avec leurs critères d'acceptation : `gh issue view <n>`. Celles de César : `gh issue list --assignee @me`. Une PR ferme son issue (`Closes #n`).

## Workflow Git

- `main` est évaluée, `develop` est la branche d'intégration et la base des PR.
- Une branche par ticket : `feat/us8-feed`, `feat/t6-front-skeleton`, `fix/...`, `docs/...`.
- Conventional commits, en anglais, vérifiés par commitlint : `feat(front): add clip feed page`. Scope = l'app ou le package.
- Toute modification passe par une PR relue par une autre personne, sans squash. Le titre de la PR suit le même format (il devient le commit de merge). Remplir `.github/pull_request_template.md`.
- Ne commit et ne push que si César le demande.
- Aucune mention de Claude ou d'un assistant IA dans les commits (pas de trailer `Co-Authored-By`), ni dans les titres et descriptions de PR (pas de ligne « Generated with »). Le commit de merge reprend le titre et la description de la PR.

## Stack et commandes

Monorepo pnpm (`apps/*`, `packages/*`), Node >= 22.22.3, TypeScript strict. Services en NestJS, front en React + Vite. NATS entre les services, Redis pour l'état partagé et BullMQ, Postgres (un schéma par service), Prisma comme ORM (`docs/adr/0001-orm.md`).

```sh
pnpm install
pnpm stack                               # infra locale : Postgres, Redis, NATS, Mailpit
pnpm --filter @hypeclip/<app> dev        # une app en local
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test   # ce que lance la CI
```

Les packages du workspace doivent être compilés avant le lint, le typecheck et les tests des apps (les scripts racine le font via `build:packages`).

## Conventions de code

- Code, identifiants et commits en anglais. Commentaires, docs et textes de l'UI en français.
- Pas de `any` sans un `eslint-disable` commenté. Aucun warning ESLint (config partagée `packages/eslint`). Prettier : pas de point-virgule, guillemets simples, 100 colonnes.
- Tests à côté du code : `*.spec.ts` pour Nest et les packages, `*.test.tsx` pour le front, avec Vitest.
- Les payloads NATS se valident avec les schémas zod de `packages/contracts` (`encodeEvent` / `decodeEvent`), jamais à la main.
- Nouvelle route : documentée dans Swagger, protégée par le bon rôle (viewer, streamer, admin).
- Avant de dire qu'une tâche est finie : `pnpm format:check`, `pnpm lint`, `pnpm typecheck` et `pnpm test` passent.
