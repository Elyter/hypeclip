# Ingestion du chat

L'`ingestion-service` lit le chat des chaînes en live et publie chaque message sur NATS (`chat.message.received`). Plusieurs instances tournent en parallèle, et **une chaîne n'est écoutée que par une seule d'entre elles** : sinon la détection compterait les messages en double et croirait voir un pic.

## Qui écoute quoi

```
channels:live            (job-runner, US4)       les chaînes à écouter
channels:live:logins     (job-runner, US4)       leur login, pour rejoindre le chat
ingestion:instance:<id>  (chaque instance, 10 s) « je suis vivante »
ingestion:instances      (set)                   les instances connues
ingestion:lease:<chaîne> (une instance, 10 s)    « j'écoute cette chaîne »
```

Chaque instance fait un tour toutes les **3 s** (`ListeningService`) :

1. elle signale qu'elle est vivante et **prolonge ses baux** ;
2. elle lit les chaînes en live, les instances vivantes et le titulaire de chaque bail ;
3. elle rend ce qui dépasse sa part, ou prend des chaînes libres (`SET ... NX EX 10`, atomique).

Un bail n'est jamais pris tant qu'il vit, et n'est prolongé que par son titulaire (script Lua : lecture du nom puis `EXPIRE`). Deux instances ne peuvent donc pas tenir la même chaîne.

## Les trois critères d'US5

| Critère                                  | Comment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Une seule instance par chaîne            | Le bail ci-dessus. L'écoute s'arrête dès que le bail est perdu, ou qu'il n'a pas pu être prolongé depuis 8 s (Redis injoignable) : mieux vaut ne plus écouter que d'écouter à deux. La garde tourne sur **son propre minuteur** (contrôle toutes les 1 s, donc au plus 9 s après le dernier renouvellement) et le délai est compté depuis l'envoi de la requête de renouvellement ; une commande Redis sans réponse échoue au bout de 2 s (`commandTimeout`), ce qui évite aussi de bloquer l'arrêt du service. |
| Reprise en 15 s au plus                  | Une instance arrêtée sans prévenir perd ses baux au bout de 10 s (TTL), les autres s'en aperçoivent à leur tour suivant (3 s) : **13 s au pire**. Mesuré avec 3 vrais processus et `kill -9` : 10 s. À l'arrêt propre (SIGTERM), les baux sont rendus et la reprise se fait en 3 s au plus (1 s mesurée).                                                                                                                                                                                                       |
| Répartition équitable, à une chaîne près | Voir ci-dessous.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### Répartition

Avec `L` chaînes et `N` instances vivantes, chaque instance vise `floor(L / N)` chaînes, et `ceil(L / N)` pour celles qui se partagent le reste (`plan.ts`) :

- une instance prend librement des chaînes libres **jusqu'à la part basse**. La somme des parts basses ne dépasse jamais `L`, donc il n'y a pas de course perdue ;
- la chaîne au-dessus de la part basse n'est prise que par une instance qui n'en a pas plus que les autres ;
- une instance **rend** ce qui dépasse la part haute, et une chaîne si elle en a deux de plus que la moins chargée (cas `2, 2, 0` quand une instance arrive après les autres) ;
- les chaînes libres sont tentées dans un ordre propre à chaque instance (hash du couple instance-chaîne) : elles ne se disputent pas toutes la même.

Une nouvelle instance prend donc sa part en quelques tours. Quand une chaîne est rendue pour équilibrer, elle n'est écoutée par personne jusqu'au tour suivant de l'instance qui la reprend (3 s au plus) : les messages de ce court intervalle sont perdus. Ça n'arrive que lors d'un changement du nombre d'instances ou de chaînes.

Les tests (`listening.service.spec.ts`) simulent des arrivées, des pannes et des chaînes qui apparaissent ou disparaissent, sur 5 graines, avec une horloge virtuelle : à chaque pas, aucune chaîne n'a deux écoutes ; une fois le calme revenu, toutes sont écoutées une fois et l'écart est d'une chaîne au plus.

## Les sources de chat (`CHAT_SOURCE`)

| Valeur   | Chaînes à écouter                                | Écoute                                                                  |
| -------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `replay` | La chaîne du scénario (`docs/replay.md`)         | Rejoue le scénario sur l'instance qui détient le bail.                  |
| `twitch` | `channels:live` + `channels:live:logins` (Redis) | Chat IRC de Twitch, une connexion par instance pour toutes ses chaînes. |
| _(vide)_ | Aucune                                           | Le service démarre sans rien ingérer (ni Redis, ni NATS).               |

### Chat Twitch (IRC)

- Connexion **anonyme** en lecture (`justinfan<nombre>`) à `wss://irc-ws.chat.twitch.tv`, sans token ni compte bot. La capacité `twitch.tv/tags` donne l'identifiant du message, de la chaîne (`room-id`) et de l'auteur, et l'heure d'envoi (`tmi-sent-ts`), qui devient `sentAt`.
- Les `JOIN` sont espacés de 600 ms (limite de Twitch : 20 par 10 s). Rejoindre 100 chaînes prend donc une minute.
- Une seule reconnexion est prévue à la fois : une chaîne ajoutée pendant l'attente est rejointe à la reconnexion, sans nouvelle tentative.
- Une connexion coupée est rouverte (1 s, puis 2 s, 4 s... jusqu'à 30 s) et les chaînes rejointes de nouveau. Une connexion muette depuis 6 minutes est considérée comme morte (Twitch envoie un `PING` toutes les 5 minutes). Les messages envoyés pendant une coupure sont perdus.
- Un message n'est publié que si son `room-id` est celui attendu pour ce login : un login qui change de titulaire ne mélange pas deux chaînes.
- Un message `/me` est publié sans son enveloppe, et un texte de plus de 500 caractères est coupé (le contrat le refuse au-delà).

## Quand l'écoute elle-même est en échec

Si une écoute se déclare en échec (Twitch injoignable depuis plus de 60 s : DNS, pare-feu sortant, panne ; ou replay qui ne peut plus publier), l'instance **rend tous ses baux et sort de la liste des instances** : les autres ne la comptent plus dans le partage et prennent ses chaînes au tour suivant. Quand l'écoute va de nouveau bien, elle se réinscrit et reprend sa part. `/health` répond 503 pendant ce temps.

## Santé

`/health` répond 503 si NATS est fermé, si Redis n'est pas prêt, si les baux n'ont pas pu être renouvelés depuis plus de 10 s, ou si une écoute est en échec (Twitch injoignable depuis 60 s, replay qui ne publie plus). Le service échoue au démarrage (code 1) si Redis ou NATS est injoignable.

À l'arrêt (SIGTERM) : les écoutes sont arrêtées, les baux rendus, l'instance se retire de la liste, puis NATS et Redis sont fermés. Les autres instances reprennent les chaînes au tour suivant, sans attendre les 10 s du bail.

## Limites

- **Le job-runner (US4) n'existe pas encore** : rien n'écrit `channels:live` pour l'instant. Avec `CHAT_SOURCE=twitch` l'ingestion ne trouve aucune chaîne tant que ce n'est pas fait. Pour essayer à la main : `SADD channels:live <id>` et `HSET channels:live:logins <id> <login>`.
- La lecture du chat Twitch n'a été vérifiée contre le vrai serveur que jusqu'à la connexion et au `JOIN` : l'analyse des messages suit le format documenté et est testée sur des lignes d'exemple.
- Un processus entièrement gelé (pause du processus, pas seulement une commande Redis lente) ne peut pas se garder lui-même : il peut écouter à deux jusqu'à son réveil. La garde protège d'une panne ou d'une lenteur de Redis.
- Le replay recommence au début quand l'instance qui le jouait disparaît.
