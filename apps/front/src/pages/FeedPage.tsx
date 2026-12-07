import { Link, useSearchParams } from 'react-router'

import { Placeholder } from '../components/Placeholder'

/** Fil des derniers clips, global ou limité aux chaînes suivies (`?filter=following`). */
export function FeedPage() {
  const [searchParams] = useSearchParams()
  const following = searchParams.get('filter') === 'following'

  return (
    <section>
      <h1>Derniers clips</h1>
      <nav aria-label="Filtre du fil" className="tabs">
        {/* Link et non NavLink : NavLink ignore la query string, les deux onglets seraient actifs. */}
        <Link
          aria-current={following ? undefined : 'page'}
          className={following ? undefined : 'active'}
          to="/"
        >
          Tous
        </Link>
        <Link
          aria-current={following ? 'page' : undefined}
          className={following ? 'active' : undefined}
          to="/?filter=following"
        >
          Mes chaînes
        </Link>
      </nav>
      <Placeholder issue="US8">
        Clips du plus récent au plus ancien, 20 par page, pagination par curseur.
      </Placeholder>
      <Placeholder issue="US9">Les nouveaux clips apparaissent en haut sans recharger.</Placeholder>
      {following && (
        <Placeholder issue="US10">Seulement les clips des chaînes suivies.</Placeholder>
      )}
    </section>
  )
}
