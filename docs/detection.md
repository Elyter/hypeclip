# Détection des moments forts

Le `detection-service` lit `chat.message.received`, repère un pic de messages sur une chaîne et publie `moment.detected` (US6). Il ne garde aucun état en mémoire : tout est dans Redis (`docs/redis.md`), donc plusieurs instances peuvent tourner ensemble (les messages sont répartis par un groupe de file NATS, `detection`).

## Principe

Le temps est celui des messages (`sentAt`), jamais l'horloge de la machine. Un replay accéléré (`docs/replay.md`) donne donc le même résultat qu'un replay en temps réel.

1. **Compter.** Chaque message incrémente le compteur de sa seconde (`detection:bucket:<chaîne>:<seconde>`).
2. **Mesurer, une fois par seconde.** Le premier message d'une nouvelle seconde déclenche une mesure : le débit est la moyenne des `DETECTION_WINDOW_SECONDS` dernières secondes complètes (5 par défaut).
3. **Comparer.** Un pic est un débit à la fois :
   - au moins `DETECTION_MIN_RATE` messages par seconde (5 par défaut) : un chat de 0,5 message par seconde qui double n'est pas un moment ;
   - au moins `DETECTION_MULTIPLIER` fois la base de la chaîne (3 par défaut).
4. **Dédoublonner.** Un pic ne crée un moment que si le cooldown de la chaîne n'est pas posé. Le cooldown dure 90 s.
5. **Publier.** `moment.detected` avec le débit mesuré (`peakRate`), la base (`baselineRate`) et la date du message qui a révélé le pic (`detectedAt`).

## La base de comparaison

La base (`detection:baseline:<chaîne>`) est une moyenne mobile du débit, mise à jour à chaque mesure (environ 60 mesures de mémoire). Pendant un pic elle bouge dix fois moins, pour qu'un pic ne devienne pas la normale. Une montée lente reste sous le seuil, parce que la base la suit : de 2 à 10 messages par seconde en 9 minutes n'est pas un pic.

La toute première mesure d'une chaîne sert de point de départ et ne peut pas être un pic.

## Le cooldown

Le cooldown est posé par un script Lua atomique : deux instances qui voient le même pic en même temps ne créent qu'un moment. Il compare des **dates de messages**, pas l'horloge : la clé garde la date du message qui l'a posée, et un pic est refusé s'il est à moins de 90 s de cette date. Un `SET NX EX` simple se tromperait en replay accéléré, où deux pics espacés de 3 minutes de chat arrivent à quelques secondes d'intervalle.

Le TTL de 90 s reste posé sur la clé pour qu'elle disparaisse seule.

## Résultats sur les scénarios de replay

Vérifiés par `detection.service.spec.ts` (sans Redis) et `detection.integration.test.ts` (avec NATS et Redis réels).

| Scénario    | Résultat attendu | Pourquoi                                                               |
| ----------- | ---------------- | ---------------------------------------------------------------------- |
| `calm`      | aucun moment     | 0,5 msg/s : sous le plancher de 5 msg/s.                               |
| `spike`     | un moment        | De 2 à 40 msg/s : un seul moment, le cooldown absorbe le reste du pic. |
| `slow-rise` | aucun moment     | 2 à 10 msg/s en 9 min : la base suit la hausse.                        |
| `raid`      | un moment        | 70 msg/s pendant 6 s. Un raid compte comme un pic : voir « Limites ».  |

Deux pics à moins de 90 s sur une chaîne ne créent qu'un moment ; à plus de 90 s, deux ; une autre chaîne n'est pas bloquée.

## Réglages

| Variable                   | Défaut                  | Rôle                                                                    |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------- |
| `REDIS_URL`                | aucun, obligatoire      | Redis exige un mot de passe : `redis://:<mot de passe>@127.0.0.1:6379`. |
| `NATS_URL`                 | `nats://127.0.0.1:4222` |                                                                         |
| `DETECTION_MULTIPLIER`     | `3`                     | Un pic vaut au moins la base multipliée par ce coefficient (plus de 1). |
| `DETECTION_MIN_RATE`       | `5`                     | Plancher absolu, en messages par seconde.                               |
| `DETECTION_WINDOW_SECONDS` | `5`                     | Durée de la moyenne, de 1 à 60 s (les compteurs vivent 120 s).          |

La sensibilité par chaîne (`detection:sensitivity:<chaîne>`, US11) n'est pas encore lue : elle viendra avec son ticket.

## Limites connues

- **Un raid est un moment.** US6 ne dit rien du cas. La détection ne regarde que le débit : un raid de 450 messages en 6 s déclenche un moment, comme un pic de hype. Distinguer les deux (nombre de comptes, textes identiques) demanderait de décider ce qu'on veut faire d'un raid.
- **`peakRate` est le débit de la première mesure au-dessus du seuil**, pas le maximum du pic : la mesure suit le pic de quelques secondes.
- **Démarrage à froid.** La base d'une chaîne jamais vue part de sa première mesure, calculée sur une fenêtre à moitié vide. Une chaîne dont le débit normal dépasse nettement 5 messages par seconde peut déclencher un faux moment dans ses premières minutes. Sans conséquence avec les replays ; à revoir quand l'écoute du vrai chat (US5) existera.
- **Messages hors d'ordre.** Un message en retard de plusieurs secondes est compté dans sa seconde (le compteur est partagé) mais peut déclencher une mesure sur une ancienne fenêtre. Sans effet sur un chat réel, où les retards sont de l'ordre de la seconde.
- **Relancer un replay accéléré** sur la même chaîne : le cooldown refuse les messages plus anciens que le dernier moment. Attendre 90 s ou supprimer `detection:cooldown:<chaîne>`.
