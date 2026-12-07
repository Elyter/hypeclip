import { defineConfig } from 'eslint/config'
import globals from 'globals'

import base from './base.js'

export default defineConfig(base, {
  languageOptions: {
    globals: globals.node,
  },
  rules: {
    // Nest lit les types des constructeurs à l'exécution pour l'injection de dépendances :
    // un import de type effacé casserait le conteneur.
    '@typescript-eslint/consistent-type-imports': 'off',
    // Les modules Nest sont des classes vides décorées.
    '@typescript-eslint/no-extraneous-class': 'off',
    'unicorn/prefer-top-level-await': 'off',
  },
})
