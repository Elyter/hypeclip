# Rejouer un chat enregistré

Pour tester la détection de moments forts, il faudrait un vrai streamer avec un vrai pic de chat, au bon moment. Le replay remplace Twitch par un fichier : l'`ingestion-service` lit des messages enregistrés et les publie sur NATS (`chat.message.received`) comme s'ils arrivaient en direct. On peut le rejouer à l'identique, autant de fois qu'on veut, et plus vite que la réalité.

## Lancer un replay

```sh
docker compose up -d --wait nats redis
REDIS_URL=redis://:redis-dev@127.0.0.1:6379 CHAT_SOURCE=replay REPLAY_SCENARIO=spike REPLAY_SPEED=20 pnpm --filter @hypeclip/ingestion-service dev
```

| Variable          | Défaut                  | Rôle                                                                                                                                                 |
| ----------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHAT_SOURCE`     | _(vide)_                | `replay` pour rejouer un fichier. Vide : le service démarre sans rien ingérer.                                                                       |
| `REPLAY_SCENARIO` | `spike`                 | Nom du fichier de `apps/ingestion-service/replays/`, sans l'extension.                                                                               |
| `REPLAY_SPEED`    | `1`                     | `1` : vitesse réelle. `20` : vingt fois plus vite. Minimum `1` : la détection ne supporte pas un chat plus lent que l'horloge (voir `detection.md`). |
| `REDIS_URL`       | _(aucun)_               | Obligatoire avec une source : les baux de chaîne sont dans Redis.                                                                                    |
| `NATS_URL`        | `nats://127.0.0.1:4222` | Serveur NATS.                                                                                                                                        |

Le service échoue au démarrage (code 1, message explicite) si la configuration est invalide, si le scénario n'existe pas ou si NATS ou Redis est injoignable. `/health` répond pendant le replay, qui tourne en arrière-plan. Un `SIGTERM` l'interrompt proprement.

## Les 4 scénarios

Chaque scénario dure 10 minutes et utilise sa propre chaîne fictive, pour que les états de détection (cooldown, base de comparaison) ne se mélangent pas.

| Scénario    | Chaîne      | Messages | Contenu                                                                                                                                               | Ce qu'il doit prouver                                          |
| ----------- | ----------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `calm`      | `900000001` | 284      | Environ 0,5 message par seconde, sans variation.                                                                                                      | Aucun moment, même après 10 min (US6).                         |
| `spike`     | `900000002` | 2128     | 2 messages par seconde, puis un pic net à 5 min : jusqu'à 40 par seconde pendant 20 s, avec des messages de hype (`POG`, `KEKW`...), puis retour à 2. | Exactement un moment (US6).                                    |
| `slow-rise` | `900000003` | 3771     | De 2 à 10 messages par seconde sur 9 min, sans saut brusque.                                                                                          | Une hausse progressive n'est pas un pic.                       |
| `raid`      | `900000004` | 1759     | 2 messages par seconde, puis environ 450 messages en 6 s venus de 215 comptes différents, avec 3 textes quasi identiques.                             | À trancher avec la détection : un raid est-il un moment fort ? |

Ces fichiers sont générés par `pnpm --filter @hypeclip/ingestion-service replays:generate` (script `scripts/generate-replays.mjs`, graine fixe). Ce ne sont pas des enregistrements de vrais streams : ce sont des chats synthétiques, reproductibles, dont les propriétés sont vérifiées par les tests (`scenarios.spec.ts`). Un enregistreur du vrai chat (`CHAT_SOURCE=twitch`) pourra écrire des fichiers dans le même format.

## Format d'un fichier

Un fichier `.jsonl`, une ligne par objet. La première ligne est l'en-tête, les suivantes sont les messages, triés par `offsetMs` :

```jsonl
{"channelId":"900000002","channelLogin":"replay_spike","description":"Pic franc à 5 min : ..."}
{"authorId":"u022","offsetMs":499,"text":"cette map est trop dure"}
{"authorId":"u053","offsetMs":537,"text":"GG"}
```

- `offsetMs` : millisecondes depuis le début du scénario.
- `text` : 500 caractères au plus, comptés en points de code (la règle du contrat).
- Une ligne invalide est refusée au chargement avec son numéro de ligne, pas au milieu du replay.

Pour ajouter un scénario, déposer un fichier dans `replays/` : son nom (lettres minuscules, chiffres et tirets) devient la valeur de `REPLAY_SCENARIO`. Un nom n'est jamais un chemin.

## Ce que reçoit la détection

Chaque message est publié sur `chat.message.received` avec :

- `messageId` : `<scénario>-<heure de départ>-<numéro>`, unique même si on rejoue le même scénario.
- `sentAt` : **le temps enregistré**, pas l'horloge réelle. À vitesse x20, dix minutes de chat portent des dates sur dix minutes alors que le replay dure trente secondes. La détection doit donc compter les messages par seconde d'après `sentAt` : elle voit alors le même débit qu'à vitesse réelle, et un chat calme accéléré ne ressemble pas à un pic.
- `channelId` et `channelLogin` : ceux de l'en-tête du scénario (`replay_calm`, `replay_spike`...). Le login accompagne chaque message parce que `moment.detected` l'exige et que la détection n'a pas d'autre moyen de le connaître.

À vitesse accélérée, `sentAt` avance plus vite que l'horloge de la machine : les TTL Redis des compteurs ne doivent pas être calculés par rapport à l'heure réelle d'arrivée.

Plusieurs répliques de l'ingestion peuvent tourner avec `CHAT_SOURCE=replay` : la chaîne du scénario est écoutée par une seule instance, grâce au même bail que pour le vrai chat (voir `ingestion.md`), donc la détection ne voit pas le chat multiplié. Si l'instance qui rejoue s'arrête, une autre reprend et **rejoue le scénario depuis le début**. `REDIS_URL` est obligatoire, comme pour toute source.

Relancer un replay accéléré repart de l'heure du nouveau démarrage : la chaîne reçoit alors des `sentAt` plus anciens que ceux du replay précédent. Pour rejouer proprement, attendre la fin du replay précédent ou repartir d'un état de détection vide pour cette chaîne.
