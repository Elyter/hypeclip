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

Les identifiants de chaîne sont ceux de Twitch (`broadcaster_id`, des chiffres). Les dates sont en ISO 8601.

## Utiliser un contrat

```ts
import { decodeEvent, encodeEvent, eventSubjects } from '@hypeclip/contracts'

// Publier : le payload est validé avant l'envoi.
nc.publish(eventSubjects.momentDetected, encodeEvent('moment.detected', moment))

// Recevoir : une erreur est levée si le message ne respecte pas le contrat.
const moment = decodeEvent('moment.detected', message.data)
```

Avec un transport NestJS, qui désérialise lui-même le JSON, `parseEvent(sujet, donnée)` valide le payload reçu.

Un service qui utilise le package l'installe dans son `package.json` (`"@hypeclip/contracts": "workspace:*"`) et porte la version de `zod`, déclaré en `peerDependencies` du package.

## Ajouter un événement

1. Un schéma dans `packages/contracts/src/` et son type avec `z.infer`.
2. Le sujet dans `eventSubjects` et le schéma dans `eventContracts` (`events.ts`).
3. Une entrée dans `samples` de `events.test.ts` : le test échoue s'il en manque une.
4. Une ligne dans le tableau ci-dessus.

## Tests

```sh
pnpm test                                      # tests unitaires, sans réseau
docker compose up -d --wait nats && pnpm test:integration   # publie et reçoit via un vrai NATS
```
