# Messages NATS

Les services échangent des événements par NATS. Chaque sujet a un schéma Zod dans `@hypeclip/contracts` : le code qui publie et celui qui reçoit valident le même schéma.

Convention de nommage : `domaine[.ressource].événement`, en minuscules, l'événement au passé.

| Sujet                   | Publié par          | Reçu par            | Schéma                      | Contenu                                                               |
| ----------------------- | ------------------- | ------------------- | --------------------------- | --------------------------------------------------------------------- |
| `chat.message.received` | `ingestion-service` | `detection-service` | `chatMessageReceivedSchema` | Un message du chat : chaîne, auteur, texte, date.                     |
| `channel.live.changed`  | `job-runner`        | `ingestion-service` | `channelLiveChangedSchema`  | Une chaîne surveillée passe en live ou le quitte.                     |
| `moment.detected`       | `detection-service` | `clip-service`      | `momentDetectedSchema`      | Un pic de chat : chaîne, débit au sommet et avant.                    |
| `clip.confirmed`        | `clip-service`      | `gateway`           | `clipConfirmedSchema`       | Le clip est créé et confirmé : identifiant Twitch, url.               |
| `clip.failed`           | `clip-service`      | `gateway`           | `clipFailedSchema`          | Le clip n'a pas été créé (`failed`) ou Twitch l'a refusé (`skipped`). |

Les identifiants de chaîne sont ceux de Twitch (`broadcaster_id`, des chiffres) et les logins sont en minuscules. Les dates sont en ISO 8601. Le texte d'un message est limité à 500 caractères, comptés en points de code (un emoji vaut 1). L'url d'un clip est en `https` vers `clips.twitch.tv` ou `www.twitch.tv`.

## Requêtes

Certains services répondent à des requêtes (un appelant attend une réponse). Leurs sujets suivent la convention `domaine[.ressource].action`, l'action au présent, ce qui les distingue des événements. Chaque sujet a un schéma pour la requête et un pour la réponse, dans `requestContracts`.

| Sujet            | Traité par     | Appelé par | Requête                             | Réponse                                                                                                                                                                  |
| ---------------- | -------------- | ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clip.list`      | `clip-service` | `gateway`  | `{ limit, channelLogin?, cursor? }` | `{ clips, nextCursor }`, `nextCursor` à `null` en fin de fil                                                                                                             |
| `user.get`       | `user-service` | `gateway`  | `{ userId }`                        | `{ user }`, `null` si le compte n'existe pas                                                                                                                             |
| `auth.login`     | `user-service` | `gateway`  | `{ code }`                          | `{ session }`, `null` si Twitch refuse le code                                                                                                                           |
| `auth.refresh`   | `user-service` | `gateway`  | `{ refreshToken }`                  | `{ session }`, `null` si le token est inconnu, expiré, révoqué ou réutilisé                                                                                              |
| `auth.logout`    | `user-service` | `gateway`  | `{ refreshToken }`                  | `{ revoked }`, `false` si la session était déjà révoquée ou inconnue                                                                                                     |
| `channel.add`    | `clip-service` | `gateway`  | `{ channelLogin }`                  | `{ status, channel }` : `added` ou `already-watched` ; `{ status: 'not-found' }` si Twitch ne connaît pas le login, `{ status: 'limit-reached' }` au-delà de 500 chaînes |
| `channel.remove` | `clip-service` | `gateway`  | `{ channelId }`                     | `{ removed }`, `false` si la chaîne n'était pas surveillée                                                                                                               |
| `channel.list`   | `clip-service` | `gateway`  | `{}`                                | `{ channels }` : `channelId`, `channelLogin`, `displayName`, `addedAt`, `isLive` (500 au plus)                                                                           |
| `clip.vote`      | `clip-service` | `gateway`  | `{ clipId, userId, value }`         | `{ score }` : somme des votes du clip, `null` si le clip n'existe pas ; un nouveau vote remplace le précédent                                                            |
| `clip.trending`  | `clip-service` | `gateway`  | `{ limit }`                         | `{ clips }` : du plus tendance au moins tendance, chacun avec son `score`                                                                                                |

Le service qui répond valide la requête avec `parseRequest(sujet, donnée)` ; l'appelant peut valider la réponse avec `parseResponse`. Un service répliqué s'abonne dans un groupe de file NATS (option `queue` du transport NestJS) pour qu'une requête ne soit traitée qu'une fois. Détail de `user-service`, de la session (`accessToken`, `refreshToken`, leurs dates d'expiration et `user`) et de la connexion : [`auth.md`](auth.md).

`clip.list` renvoie une page du fil, du plus récent au plus ancien : tri par `confirmedAt DESC, puis clipId DESC` (`clipId` départage deux clips confirmés au même instant). Le curseur se compare dans le même sens : la page suivante commence au premier clip strictement après le couple `(confirmedAt, clipId)` du dernier clip reçu. `limit` va de 1 à 50 ; sans `channelLogin`, c'est le fil global. Le filtre porte sur le login de la chaîne, celui de l'url de sa page (`/channels/:login`) : c'est le seul identifiant dont dispose le front. Le curseur est opaque : l'appelant renvoie tel quel le `nextCursor` reçu pour avoir la page suivante, et seul `clip-service` sait le lire (par exemple la position du dernier clip de la page, encodée en base64url). Une pagination par curseur, plutôt que par numéro de page, ne saute ni ne répète de clip quand de nouveaux arrivent entre deux pages. Une page vide est toujours la dernière : `{ clips: [], nextCursor: "..." }` est refusé par le contrat, pour qu'un client qui boucle jusqu'à `nextCursor: null` ne redemande pas la même page sans fin. `clipId` fait 100 caractères ASCII au plus (lettres, chiffres, `_` et `-`, comme dans `packages/twitch`), pour que le curseur (200 caractères au plus) puisse toujours encoder la position du dernier clip.

## Utiliser un contrat

```ts
import { decodeEvent, encodeEvent, eventSubjects } from '@hypeclip/contracts'

// Publier : le payload est validé avant l'envoi.
nc.publish(eventSubjects.momentDetected, encodeEvent('moment.detected', moment))

// Recevoir : une erreur est levée si le message ne respecte pas le contrat.
const moment = decodeEvent('moment.detected', message.data)
```

Avec un transport NestJS, qui désérialise lui-même le JSON, `parseEvent(sujet, donnée)` valide le payload reçu.

**Publier avec `encodeEvent`, pas avec un `ClientProxy` Nest.** Le client NATS de Nest enveloppe le message dans `{ pattern, data }`, alors que les contrats décrivent le JSON brut : un abonné qui fait `decodeEvent` sur un message enveloppé échoue. Un serveur Nest, lui, accepte le JSON brut : il en fait `{ pattern: <sujet>, data: <payload> }`. Un consommateur peut donc utiliser `@EventPattern('chat.message.received')`, à condition que le payload n'ait pas de champ nommé `data` ou `pattern` au premier niveau (aucun des contrats actuels n'en a).

Un service qui utilise le package l'installe dans son `package.json` (`"@hypeclip/contracts": "workspace:*"`) et porte la version de `zod` (4 ou plus : les schémas utilisent `z.iso`, `z.uuid` et `z.url`), déclaré en `peerDependencies` du package.

Pour une requête, avec un client NestJS :

```ts
import { requestSubjects } from '@hypeclip/contracts'

const { user } = await firstValueFrom(client.send(requestSubjects.userGet, { userId }))
const { clips, nextCursor } = await firstValueFrom(
  client.send(requestSubjects.clipList, { limit: 20 }),
)
```

Ici le `ClientProxy` convient : il enveloppe la requête, mais c'est un serveur Nest (`@MessagePattern`) qui y répond et la désenveloppe.

## Ajouter un événement

1. Un schéma dans `packages/contracts/src/` et son type avec `z.infer`.
2. Le sujet dans `eventSubjects` et le schéma dans `eventContracts` (`events.ts`).
3. Une entrée dans `samples` de `events.spec.ts` : le test échoue s'il en manque une.
4. Une ligne dans le tableau ci-dessus.

Pour une requête : les schémas dans `packages/contracts/src/`, le sujet dans `requestSubjects` et les schémas dans `requestContracts` (`requests.ts`), un exemple dans `samples` de `requests.spec.ts`, et une ligne dans le tableau des requêtes.

## Tests

Les tests unitaires s'appellent `*.spec.ts` et ceux qui demandent NATS `*.integration.test.ts` : la CI ne collecte que les premiers.

```sh
pnpm test                                      # tests unitaires, sans réseau
docker compose up -d --wait nats && pnpm test:integration   # publie et reçoit via un vrai NATS
```
