import { type ClipListResponse } from '@hypeclip/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'

import { fetchClipPage } from './clips'

/** Clé de cache du fil : une entrée pour le fil global, une par chaîne. */
export function clipFeedKey(channelLogin?: string) {
  return ['clips', channelLogin ?? 'all'] as const
}

/** Le fil des clips, page par page : `fetchNextPage` charge la suite à partir du dernier curseur. */
export function useClipFeed(channelLogin?: string) {
  return useInfiniteQuery({
    // `null` en fin de fil : TanStack Query en déduit `hasNextPage === false`. Type explicite :
    // l'ordre alphabétique des clés place cette fonction avant `queryFn`, dont TypeScript l'aurait déduit.
    getNextPageParam: (lastPage: ClipListResponse) => lastPage.nextCursor,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => fetchClipPage({ channelLogin, cursor: pageParam, signal }),
    queryKey: clipFeedKey(channelLogin),
  })
}
