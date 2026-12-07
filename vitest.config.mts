import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      // src/generated : client Prisma, généré.
      exclude: ['**/src/generated/**'],
      include: ['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
    },
    projects: [
      {
        // Pas besoin de SWC : Vite (Oxc) lit emitDecoratorMetadata dans le tsconfig de chaque app,
        // ce qui suffit à l'injection de dépendances de NestJS.
        test: {
          environment: 'node',
          include: ['apps/*/src/**/*.spec.ts', 'packages/*/src/**/*.spec.ts'],
          name: 'back',
        },
      },
      // Le front garde sa config Vite (plugin React).
      'apps/front',
    ],
  },
})
