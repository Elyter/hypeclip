# Front

React 19 + Vite, React Router (mode data, `createBrowserRouter`) et TanStack Query. Lancement : `pnpm --filter @hypeclip/front dev`, puis http://localhost:5173.

## Organisation

| Fichier                    | Rôle                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.tsx`             | Point d'entrée : crée le router navigateur et le client TanStack Query                                                            |
| `src/App.tsx`              | Providers ; router et client injectés pour que les tests passent les leurs                                                        |
| `src/routes.tsx`           | Table des routes                                                                                                                  |
| `src/lib/query-client.ts`  | Options par défaut des requêtes (données fraîches 30 s via `staleTime`, 1 nouvel essai sauf sur une 4xx, pas de refetch au focus) |
| `src/lib/relative-time.ts` | Dates relatives en français (« il y a 2 min »)                                                                                    |
| `src/api/`                 | Appels HTTP à la gateway, hooks TanStack Query, fausse gateway                                                                    |
| `src/auth/`                | La session : `AuthProvider`, `useAuth()` et l'access token en mémoire                                                             |
| `src/components/`          | Composants partagés (`Layout`, `Placeholder`, `ClipFeed`, `ClipCard`, `AuthButton`, `LoginNotice`)                                |
| `src/pages/`               | Un composant par écran                                                                                                            |

Les tests (`*.test.tsx`, ou `*.test.ts` sans JSX ; Vitest + Testing Library, jsdom) montent l'app avec `createMemoryRouter` et remplacent `fetch` par la fausse gateway (`vi.stubGlobal`).

## Appels à la gateway

Tous les appels HTTP passent par `src/api/` : aucun composant n'appelle `fetch` lui-même.

- `client.ts` : la base d'URL et `getJson`, qui lève une `ApiError` sur un statut d'erreur. Avec une session, `getJson` envoie l'access token (`Authorization: Bearer`) ; sur un 401, il renouvelle la session et rejoue l'appel une fois.
- `auth.ts` : `refreshAccess` (`POST /auth/refresh`), `logoutRequest` (`POST /auth/logout`) et `loginUrl`. Voir [Connexion](#connexion-us1).
- `clips.ts` : `fetchClipPage`, une page du fil via `GET /clips`. La réponse est validée avec `clipListResponseSchema` de `@hypeclip/contracts` : une réponse hors contrat, par exemple une url de clip qui ne mène pas à Twitch, est traitée comme une erreur.
- `use-clip-feed.ts` : le hook `useClipFeed(channelLogin?)` (`useInfiniteQuery`), une entrée de cache par fil (`['clips', 'all']`, `['clips', login]`).

| Variable        | Rôle                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`  | Base de la gateway. Par défaut en développement : `http://localhost:3000`. Obligatoire pour un build de production. |
| `VITE_FAKE_API` | `true` : une fausse gateway en mémoire (`src/api/fake-api.ts`, 65 clips, 400 ms de latence) remplace la vraie.      |

Modèle dans `apps/front/.env.example` (`cp .env.example .env`). En production, la branche de la fausse gateway disparaît du bundle. La gateway autorise en CORS l'origine de son `FRONT_URL` (`http://localhost:5173` par défaut) ; `GATEWAY_CORS_ORIGINS` peut en ajouter d'autres.

## Connexion (US1)

Le flux complet est décrit dans [`auth.md`](auth.md#connexion-avec-twitch) ; côté front :

- **Se connecter** : le bouton « Se connecter avec Twitch » est un lien vers `${VITE_API_URL}/auth/twitch`, une navigation pleine page. La gateway redirige vers Twitch, puis revient sur le front avec le cookie de session `hc_refresh` (`httpOnly`, illisible par le JavaScript).
- **`AuthProvider`** (dans `App`) : au chargement, `POST /auth/refresh` avec `credentials: 'include'`. Une réponse 200 donne l'access token et l'utilisateur ; un 401, le visiteur. `useAuth()` renvoie `{ status: 'loading' | 'anonymous' | 'authenticated', user?, loginUrl, logout }`.
- **Access token en mémoire seulement** (`src/auth/access-token.ts`), jamais dans `localStorage` : un rechargement de page le redemande avec le cookie.
- **Renouvellement** : programmé une minute avant l'expiration de l'access token (15 min), et sur un 401 d'un appel API. Un seul renouvellement à la fois dans l'onglet. Entre onglets, un verrou `navigator.locks` (`hypeclip-auth-refresh`) les fait passer l'un après l'autre : le second envoie déjà le nouveau cookie.
  - Le délai se compte à partir de la réception, avec la durée de vie lue dans le token (`exp - iat`) : une horloge du poste décalée ne le fausse pas. Il ne descend jamais sous 30 s.
  - En cas de panne, seul un 401 déconnecte. Nouveaux essais après 2 s, 5 s, 15 s, 30 s, puis toutes les minutes, et tout de suite à l'événement `online`. Un appel dure 10 s au plus.
- **Se déconnecter** : visiteur tout de suite, puis `POST /auth/logout`, même si la gateway ne répond pas. Un renouvellement encore en route est ignoré à son retour. La requête passe sous le même verrou que les renouvellements : elle part après celui d'un autre onglet, avec le dernier cookie.
- **Cache des requêtes** : réinitialisé (`queryClient.resetQueries()`) à la déconnexion et quand le compte change (connexion à un autre compte dans un autre onglet). Les données propres à l'ancien compte disparaissent, les requêtes affichées sont refaites.
- **Chargement** : pendant le premier renouvellement, l'en-tête garde un emplacement vide à la place du bouton, pour qu'un utilisateur connecté ne voie pas « Se connecter » s'afficher.
- **Retour en erreur** : la gateway ajoute `?login=error` ou `?login=cancelled` ; `LoginNotice` affiche un message puis retire le paramètre de l'URL. Le message se ferme, et disparaît au changement de page. L'échec est annoncé comme une alerte (`role="alert"`), l'annulation comme un statut (`role="status"`).

Le front et la gateway doivent être sur le même site (même domaine enregistrable) pour que le cookie parte avec les appels : `localhost` en développement.

La fausse gateway (`VITE_FAKE_API=true`) n'a jamais de session : `POST /auth/refresh` répond 401.

## Fil des clips (US8)

`ClipFeed` affiche le fil global sur `/` et celui d'une chaîne sur `/channels/:login` :

- `GET /clips?limit=20[&channelLogin=<login>][&cursor=<nextCursor>]`, qui répond `{ clips, nextCursor }` ; les clips arrivent du plus récent au plus ancien.
- « Charger plus » demande la page suivante avec le `nextCursor` reçu, tel quel. `nextCursor` à `null` : le bouton laisse place à « Fin du fil. ».
- États : chargement, fil vide (message propre à la chaîne sur sa page), erreur au premier chargement avec « Réessayer », erreur sur la page suivante (les clips déjà affichés restent, « Charger plus » relance).
- Chaque clip s'ouvre sur Twitch dans un nouvel onglet (`rel="noopener noreferrer"`). Le contrat ne fournit ni titre ni vignette : la carte affiche une tuile ▶, la chaîne (fil global seulement, lien vers sa page) et l'âge du clip.
- Sur `/?filter=following`, le fil attend US10 : seule la zone `Placeholder` s'affiche.

Le filtre par chaîne se fait sur le login (`channelLogin`), le seul identifiant que porte l'URL de la page. Contrat : `clip.list` (#39) ; route : `GET /clips` de la gateway (#40).

Erreurs de la gateway : 400 (paramètres refusés), 429 (débit dépassé), 502, 503 ou 504 (`clip-service` injoignable ou trop lent). Le message affiché distingue le débit dépassé et l'indisponibilité du service. Une erreur 4xx n'est pas réessayée automatiquement, une 5xx l'est une fois.

## Routes

| Route                | Écran                  | Rôle requis | User stories |
| -------------------- | ---------------------- | ----------- | ------------ |
| `/`                  | Fil des derniers clips | aucun       | US8, US9     |
| `/?filter=following` | Fil « Mes chaînes »    | viewer      | US10         |
| `/channels/:login`   | Page d'une chaîne      | aucun       | US8, US10    |
| `/settings`          | Réglages streamer      | streamer    | US11         |
| `/admin`             | Administration         | admin       | US2, US3     |

Les rôles ne sont pas encore vérifiés côté front ; la connexion (US1) donne maintenant le rôle de l'utilisateur. Le front masquera ce que l'utilisateur ne peut pas faire, mais c'est la gateway qui refuse l'accès (403).

## Maquettes en fil de fer

Les zones en pointillés de l'app (`Placeholder`) correspondent aux blocs ci-dessous, avec la user story qui les livrera.

### Fil (`/`)

```
┌──────────────────────────────────────────────────────────────────┐
│ Hypeclip   Fil  Ma chaîne  Administration   [Se connecter Twitch]│
├──────────────────────────────────────────────────────────────────┤
│ Derniers clips                                                   │
│ Tous | Mes chaînes                                               │
│ ┌──────────────────────────────────────────────────────────────┐ │
│ │ ● 1 nouveau clip                                    (US9)    │ │
│ └──────────────────────────────────────────────────────────────┘ │
│ ┌────────────┐  zerator · il y a 2 min                           │
│ │ ▶ vignette │  Ouvrir sur Twitch ↗                              │
│ └────────────┘                                                   │
│ ┌────────────┐  kamet0 · il y a 5 min                            │
│ │ ▶ vignette │  Ouvrir sur Twitch ↗                              │
│ └────────────┘                                                   │
│                     [ Charger plus ]   (20 par page, curseur)    │
└──────────────────────────────────────────────────────────────────┘
```

Cliquer sur un clip ouvre Twitch dans un nouvel onglet (le lecteur intégré viendra peut-être plus tard). Cliquer sur le nom de la chaîne mène à sa page.

### Page d'une chaîne (`/channels/:login`)

```
┌──────────────────────────────────────────────────────────────────┐
│ Hypeclip   Fil  Ma chaîne  Administration          [@viewer ▾]   │
├──────────────────────────────────────────────────────────────────┤
│ zerator  ● en live                               [ Suivre ]      │
│                                                                  │
│ ┌────────────┐  il y a 2 min                                     │
│ │ ▶ vignette │  Ouvrir sur Twitch ↗                              │
│ └────────────┘                                                   │
│ …                                [ Charger plus ]                │
└──────────────────────────────────────────────────────────────────┘
```

`Suivre` devient `Ne plus suivre` une fois la chaîne suivie (US10). Visiteur non connecté : le bouton propose de se connecter.

### Réglages streamer (`/settings`)

```
┌──────────────────────────────────────────────────────────────────┐
│ Hypeclip   Fil  Ma chaîne  Administration         [@streamer ▾]  │
├──────────────────────────────────────────────────────────────────┤
│ Ma chaîne                                                        │
│                                                                  │
│ Sensibilité de la détection                                      │
│ Peu de clips  ├──────────●──────────┤  Beaucoup de clips         │
│ S'applique au prochain calcul, sans redémarrage.                 │
│                                            [ Enregistrer ]       │
└──────────────────────────────────────────────────────────────────┘
```

Le streamer ne règle que sa propre chaîne (US11).

### Administration (`/admin`)

```
┌──────────────────────────────────────────────────────────────────┐
│ Hypeclip   Fil  Ma chaîne  Administration            [@admin ▾]  │
├──────────────────────────────────────────────────────────────────┤
│ Administration                                                   │
│                                                                  │
│ Chaînes surveillées                                    (US3)     │
│ [ login Twitch           ] [ Ajouter ]                           │
│ zerator    ● en live                              [ Retirer ]    │
│ kamet0     ○ hors ligne                           [ Retirer ]    │
│                                                                  │
│ Utilisateurs                                           (US2)     │
│ alice      [ viewer   ▾ ]                                        │
│ bob        [ streamer ▾ ]                                        │
└──────────────────────────────────────────────────────────────────┘
```

Un login Twitch inexistant ou déjà surveillé affiche un message d'erreur sous le champ.
