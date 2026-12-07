import { defineConfig } from 'prisma/config'

// `process.env` plutôt que le helper `env()` de Prisma : `prisma generate` (postinstall, CI,
// Docker) doit marcher sans base, donc sans DATABASE_URL.
export default defineConfig({
  datasource: {
    // Le schéma `identity` est à donner dans l'URL (`?schema=identity`) : sans lui, la CLI
    // travaille dans `public`, interdit au rôle identity_svc.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
    url: process.env.DATABASE_URL ?? '',
  },
  migrations: {
    path: 'prisma/migrations',
  },
  schema: 'prisma/schema.prisma',
})
