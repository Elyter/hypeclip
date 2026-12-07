import { ApiError } from '../api/client'
import { useClipFeed } from '../api/use-clip-feed'
import { ClipCard } from './ClipCard'

interface ClipFeedProps {
  /** Login de la chaîne ; absent, le fil global. */
  readonly channelLogin?: string
}

/** Le fil des clips (US8) : du plus récent au plus ancien, 20 par page, « Charger plus » par curseur. */
export function ClipFeed({ channelLogin }: ClipFeedProps) {
  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    isFetchNextPageError,
    isRefetching,
    refetch,
  } = useClipFeed(channelLogin)

  if (data === undefined) {
    return isError ? (
      <div className="feed-status" role="alert">
        <p>Impossible de charger les clips. {failureReason(error)}</p>
        <button
          className="button"
          disabled={isRefetching}
          onClick={() => void refetch()}
          type="button"
        >
          Réessayer
        </button>
      </div>
    ) : (
      <p className="feed-status" role="status">
        Chargement des clips…
      </p>
    )
  }

  const clips = data.pages.flatMap((page) => page.clips)

  if (clips.length === 0) {
    return (
      <p className="feed-status">
        {channelLogin
          ? `Aucun clip pour ${channelLogin} pour l'instant.`
          : "Aucun clip pour l'instant. Ils apparaîtront ici dès qu'un chat s'enflamme."}
      </p>
    )
  }

  return (
    <>
      <ol aria-label="Clips" className="clip-list">
        {clips.map((clip) => (
          <ClipCard clip={clip} key={clip.clipId} showChannel={!channelLogin} />
        ))}
      </ol>
      <div className="feed-footer">
        {isFetchNextPageError && (
          <p role="alert">Impossible de charger la suite du fil. {failureReason(error)}</p>
        )}
        {hasNextPage ? (
          <button
            className="button"
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
            type="button"
          >
            {isFetchingNextPage ? 'Chargement…' : 'Charger plus'}
          </button>
        ) : (
          <p className="muted">Fin du fil.</p>
        )}
      </div>
    </>
  )
}

/** La cause d'un échec, pour l'utilisateur. La gateway répond 429 au-delà de son débit, 5xx si clip-service est injoignable. */
function failureReason(error: Error | null): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return 'Trop de requêtes : patientez un instant avant de réessayer.'
    }

    if (error.status >= 500) {
      return 'Le service des clips ne répond pas pour le moment.'
    }
  }

  return 'La gateway ne répond pas ou a renvoyé une réponse inattendue.'
}
