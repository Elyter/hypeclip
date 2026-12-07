# Détection des moments forts

Le `detection-service` lit `chat.message.received`, repère un pic de messages sur une chaîne et publie `moment.detected` (US6). Il ne garde aucun état en mémoire : tout est dans Redis (`docs/redis.md`), donc plusieurs instances peuvent tourner ensemble (les messages sont répartis par un groupe de file NATS, `detection`).

## Principe

Le temps est celui des messages (`sentAt`), jamais l'horloge de la machine. Un replay accéléré (`docs/replay.md`) donne donc le même résultat qu'un replay en temps réel.

1. **Compter.** Chaque message incrémente le compteur de sa seconde (`detection:bucket:<chaîne>:<seconde>`).
2. **Mesurer, une fois par seconde.** Le premier message d'une nouvelle seconde déclenche une mesure : le débit est la moyenne des `DETECTION_WINDOW_SECONDS` dernières secondes complètes (5 par défaut).
3. **Comparer.** Un pic est un débit à la fois :
   - au moins `DETECTION_MIN_RATE` messages par seconde (5 par défaut, strictement positif) : un chat de 0,5 message par seconde qui double n'est pas un moment ;
   - au moins `DETECTION_MULTIPLIER` fois la base de la chaîne (3 par défaut).
4. **Dédoublonner.** Un pic ne crée un moment que si le cooldown de la chaîne n'est pas posé. Le cooldown dure 90 s.
5. **Publier.** `moment.detected` avec le débit mesuré (`peakRate`), la base (`baselineRate`) et la date du message qui a révélé le pic (`detectedAt`).

## La base de comparaison

La base (`detection:baseline:<chaîne>`) est une moyenne mobile du débit, mise à jour à chaque mesure (environ 60 mesures de mémoire). Pendant un pic elle bouge dix fois moins, pour qu'un pic ne devienne pas la normale. Une montée lente reste sous le seuil, parce que la base la suit : de 2 à 10 messages par seconde en 9 minutes n'est pas un pic.

La clé contient un JSON `{ rate, samples, since }` : le débit normal, le nombre de mesures faites sur une fenêtre complète, et la seconde (temps du chat) de la toute première mesure.

### Chauffe

Une chaîne jamais vue (ou dont Redis a perdu les clés) n'a pas de base. La détection ne cherche alors aucun pic :

1. Tant que `fenêtre` secondes ne se sont pas écoulées depuis la première mesure, le débit mesuré est trop bas (la fenêtre n'a pas pu se remplir) : la mesure est ignorée.
2. Les 30 mesures suivantes (une par seconde de chat, donc environ 30 s) font la moyenne qui devient la base. Aucun pic n'est cherché.
3. Ensuite seulement, un pic peut déclencher un moment.

Sans cette chauffe, une chaîne à 10 msg/s qui démarre aurait une base à 0 et publierait un faux moment à 3 s, 93 s, 183 s... Un vrai pic dans les 35 premières secondes d'une chaîne n'est pas détecté. Si le temps du chat revient en arrière (replay relancé), la chaîne repart de zéro.

### Plusieurs instances

La base est lue, recalculée et écrite avec une écriture conditionnelle (comparer puis écrire, en Lua) : si une autre instance a écrit entre-temps, le calcul est refait sur la valeur à jour. Aucune mise à jour n'est perdue (testé avec 10 écritures simultanées sur Redis réel).

## Le cooldown

Le cooldown est posé par un script Lua atomique : deux instances qui voient le même pic en même temps ne créent qu'un moment. Il compare des **dates de messages**, pas l'horloge : la clé garde la date du message qui l'a posée, et un pic est refusé s'il est à moins de 90 s de cette date. Un `SET NX EX` simple se tromperait en replay accéléré, où deux pics espacés de 3 minutes de chat arrivent à quelques secondes d'intervalle.

Le refus vaut avant comme après la date posée (un message en retard ne passe pas non plus). Le TTL de 90 s reste posé sur la clé pour qu'elle disparaisse seule.

Les TTL (cooldown 90 s, compteurs 120 s) suivent l'horloge réelle, alors que la détection suit le temps du chat. Ça ne pose pas de problème tant que le chat avance au moins aussi vite que l'horloge, ce que garantit `REPLAY_SPEED >= 1` côté ingestion (valeur minimale imposée). En dessous, une clé expirerait avant la fin de sa fenêtre.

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

## Santé et arrêt

- `/health` répond 503 si NATS est fermé, si Redis n'est pas prêt (coupé, en reconnexion, mot de passe refusé) ou si la boucle d'écoute s'est arrêtée. Un orchestrateur relance alors le service.
- Au démarrage, le service attend Redis puis NATS avant de s'abonner : un mot de passe Redis faux arrête le service avec « Redis inaccessible : WRONGPASS... ».
- À l'arrêt (SIGTERM), l'abonnement est vidé en premier : les messages déjà reçus sont traités et leurs moments publiés, puis la connexion NATS est fermée. Vider la connexion d'abord aurait fait échouer la publication d'un moment dont le cooldown était déjà posé.

## Limites connues

- **Un raid est un moment.** US6 ne dit rien du cas. La détection ne regarde que le débit : un raid de 450 messages en 6 s déclenche un moment, comme un pic de hype. Distinguer les deux (nombre de comptes, textes identiques) demanderait de décider ce qu'on veut faire d'un raid.
- **`peakRate` est le débit de la première mesure au-dessus du seuil**, pas le maximum du pic : la mesure suit le pic de quelques secondes.
- **Un pic dans les 35 premières secondes d'une chaîne n'est pas détecté** (chauffe, voir plus haut).
- **Un moment peut être perdu si NATS tombe entre la pose du cooldown et la publication.** Le cooldown reste posé 90 s. Le client NATS garde les publications en attente pendant une reconnexion, donc seul un arrêt brutal du processus à cet instant précis le provoque.
- **Messages hors d'ordre.** Un message en retard de plusieurs secondes est compté dans sa seconde (le compteur est partagé) mais peut déclencher une mesure sur une ancienne fenêtre. Sans effet sur un chat réel, où les retards sont de l'ordre de la seconde.
- **Relancer un replay** sur la même chaîne moins de 90 s après un moment : les pics à moins de 90 s de ce moment (dans le temps du chat) sont refusés. Attendre 90 s ou supprimer `detection:cooldown:<chaîne>`.
