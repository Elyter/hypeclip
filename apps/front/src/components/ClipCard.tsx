import { type Clip } from '@hypeclip/contracts'
import { Link } from 'react-router'

import { formatRelativeTime } from '../lib/relative-time'

interface ClipCardProps {
  readonly clip: Clip
  /** Affiche la chaîne, avec un lien vers sa page. Inutile sur la page de la chaîne elle-même. */
  readonly showChannel: boolean
}

/**
 * Un clip du fil. Il s'ouvre sur Twitch dans un nouvel onglet : l'url vient du contrat, qui
 * n'accepte que `https://clips.twitch.tv` ou `https://www.twitch.tv`.
 */
export function ClipCard({ clip, showChannel }: ClipCardProps) {
  const age = formatRelativeTime(clip.confirmedAt)

  return (
    <li className="clip-card">
      {/* Vignette cliquable à la souris ; au clavier et au lecteur d'écran, le lien texte suffit. */}
      <a
        aria-hidden="true"
        className="clip-thumb"
        href={clip.url}
        rel="noopener noreferrer"
        tabIndex={-1}
        target="_blank"
      >
        ▶
      </a>
      <div className="clip-meta">
        <p>
          {showChannel && (
            <>
              <Link className="clip-channel" to={`/channels/${clip.channelLogin}`}>
                {clip.channelLogin}
              </Link>
              {' · '}
            </>
          )}
          <time dateTime={clip.confirmedAt} title={new Date(clip.confirmedAt).toLocaleString('fr')}>
            {age}
          </time>
        </p>
        <a
          aria-label={`Ouvrir sur Twitch le clip de ${clip.channelLogin}, ${age} (nouvel onglet)`}
          href={clip.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          Ouvrir sur Twitch ↗
        </a>
      </div>
    </li>
  )
}
