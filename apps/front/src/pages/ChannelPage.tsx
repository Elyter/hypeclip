import { useParams } from 'react-router'

import { ClipFeed } from '../components/ClipFeed'

/** Page d'une chaîne : ses clips et le bouton pour la suivre. */
export function ChannelPage() {
  const { login } = useParams()

  return (
    <section>
      <div className="page-header">
        <h1>{login}</h1>
        {/* US10 : suivre / ne plus suivre. */}
        <button className="button" disabled type="button">
          Suivre
        </button>
      </div>
      <ClipFeed channelLogin={login} />
    </section>
  )
}
