import { Placeholder } from '../components/Placeholder'

/** Administration : chaînes surveillées et rôles des utilisateurs. */
export function AdminPage() {
  return (
    <section>
      <h1>Administration</h1>
      <h2>Chaînes surveillées</h2>
      <Placeholder issue="US3">
        Ajouter une chaîne par son login Twitch, retirer une chaîne.
      </Placeholder>
      <h2>Utilisateurs</h2>
      <Placeholder issue="US2">Attribuer un rôle : admin, streamer ou viewer.</Placeholder>
    </section>
  )
}
