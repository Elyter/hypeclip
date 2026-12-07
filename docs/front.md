# Front

React 19 + Vite, React Router (mode data, `createBrowserRouter`) et TanStack Query. Lancement : `pnpm --filter @hypeclip/front dev`, puis http://localhost:5173.

## Organisation

| Fichier                   | Rôle                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `src/main.tsx`            | Point d'entrée : crée le router navigateur et le client TanStack Query                                           |
| `src/App.tsx`             | Providers ; router et client injectés pour que les tests passent les leurs                                       |
| `src/routes.tsx`          | Table des routes                                                                                                 |
| `src/lib/query-client.ts` | Options par défaut des requêtes (données fraîches 30 s via `staleTime`, 1 nouvel essai, pas de refetch au focus) |
| `src/components/`         | Composants partagés (`Layout`, `Placeholder`)                                                                    |
| `src/pages/`              | Un composant par écran                                                                                           |

Les tests (`*.test.tsx`, Vitest + Testing Library, jsdom) montent l'app avec `createMemoryRouter`.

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

Cliquer sur un clip ouvre le lecteur Twitch intégré, ou Twitch dans un nouvel onglet. Cliquer sur le nom de la chaîne mène à sa page.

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
