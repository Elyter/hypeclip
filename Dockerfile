# Image d'un service Nest du monorepo, choisi par l'argument APP (nom du dossier dans apps/).
#   docker build --build-arg APP=user-service .
# Dans docker-compose.yml, chaque service passe son APP. Détails : docs/setup.md

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# La version de pnpm est celle de `packageManager`, installée par Corepack.
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG APP
RUN test -n "$APP" || (echo "argument APP manquant, ex. --build-arg APP=user-service" && exit 1)
COPY . .
# `@hypeclip/APP...` : l'app et les packages du workspace dont elle dépend.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@hypeclip/${APP}..."
RUN pnpm --filter "@hypeclip/${APP}..." build
# Copie autonome de l'app : dépendances de prod seulement, packages du workspace inclus.
# --ignore-scripts : le code est déjà compilé, et le postinstall `prisma generate` échouerait sans
# la CLI Prisma, qui est une dépendance de dev.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter "@hypeclip/${APP}" deploy --prod --ignore-scripts /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
CMD ["node", "dist/main.js"]
