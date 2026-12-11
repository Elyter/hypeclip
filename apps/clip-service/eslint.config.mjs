import nest from '@hypeclip/eslint/nest'
import { defineConfig } from 'eslint/config'

export default defineConfig(nest, {
  // prisma.config.ts est lu par la CLI Prisma, hors du tsconfig de l'app (rootDir src). Réglé sur
  // tous les fichiers TS : le project service est partagé et créé avec les options du premier lu.
  files: ['**/*.ts'],
  languageOptions: {
    parserOptions: { projectService: { allowDefaultProject: ['prisma.config.ts'] } },
  },
})
