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
| `src/components/`          | Composants partagés (`Layout`, `Placeholder`, `ClipFeed`, `ClipCard`)                                                             |
| `src/pages/`               | Un composant par écran                                                                                                            |

Les tests (`*.test.tsx`, ou `*.test.ts` sans JSX ; Vitest + Testing Library, jsdom) montent l'app avec `createMemoryRouter` et remplacent `fetch` par la fausse gateway (`vi.stubGlobal`).

## Appels à la gateway

Tous les appels HTTP passent par `src/api/` : aucun composant n'appelle `fetch` lui-même.

- `client.ts` : la base d'URL et `getJson`, qui lève une `ApiError` sur un statut d'erreur.
- `clips.ts` : `fetchClipPage`, une page du fil via `GET /clips`. La réponse est validée avec `clipListResponseSchema` de `@hypeclip/contracts` : une réponse hors contrat, par exemple une url de clip qui ne mène pas à Twitch, est traitée comme une erreur.
- `use-clip-feed.ts` : le hook `useClipFeed(channelLogin?)` (`useInfiniteQuery`), une entrée de cache par fil (`['clips', 'all']`, `['clips', login]`).

| Variable        | Rôle                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`  | Base de la gateway. Par défaut en développement : `http://localhost:3000`. Obligatoire pour un build de production. |
| `VITE_FAKE_API` | `true` : une fausse gateway en mémoire (`src/api/fake-api.ts`, 65 clips, 400 ms de latence) remplace la vraie.      |

Modèle dans `apps/front/.env.example` (`cp .env.example .env`). En production, la branche de la fausse gateway disparaît du bundle. La gateway doit autoriser l'origine du front en CORS (`GATEWAY_CORS_ORIGINS`, `http://localhost:5173` par défaut).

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

Les rôles ne sont pas encore vérifiés côté front : il faut la connexion (US1). Le front masquera ce que l'utilisateur ne peut pas faire, mais c'est la gateway qui refuse l'accès (403).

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
