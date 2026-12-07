// Mêmes règles pour le hook commit-msg et pour la CI (titre de PR et commits).
export default {
  extends: ['@commitlint/config-conventional'],
  // Commits de merge créés par GitHub (« titre de la PR (#N) ») : leur titre a déjà été vérifié
  // comme titre de PR, et leur corps reprend la description de la PR, en texte libre.
  ignores: [(message) => /\(#\d+\)$/.test(message.split('\n', 1)[0] ?? '')],
}
