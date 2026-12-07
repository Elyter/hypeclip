import { Placeholder } from '../components/Placeholder'

/** Réglages du streamer connecté, pour sa propre chaîne. */
export function StreamerSettingsPage() {
  return (
    <section>
      <h1>Ma chaîne</h1>
      <Placeholder issue="US11">
        Sensibilité de la détection, appliquée au calcul suivant sans redémarrage.
      </Placeholder>
    </section>
  )
}
