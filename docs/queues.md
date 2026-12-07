# Queues BullMQ

Les queues vivent dans Redis, sous le préfixe `bull` (`bullPrefix()` de `@hypeclip/redis-keys`).

| Queue         | Producteur et worker | Job                                    | Essais                          |
| ------------- | -------------------- | -------------------------------------- | ------------------------------- |
| `clip-create` | `clip-service`       | Créer et confirmer le clip d'un moment | 5, attente 10, 20, 40 puis 80 s |

## `clip-create`

Pourquoi une queue plutôt que traiter `moment.detected` directement :

- **Les essais.** Un appel à Twitch qui échoue (429, 5xx, timeout) est retenté plus tard sans bloquer la réception des moments suivants.
- **La reprise.** Un `clip-service` arrêté en plein job ne perd pas le moment : BullMQ relance le job sur une autre instance. Le moment ne repasse pas par NATS, qui ne garde pas les messages.
- **L'attente.** Chaque job attend jusqu'à 60 s la confirmation de Twitch. Le worker en traite 10 en parallèle.

Le `jobId` est l'identifiant du moment : ajouter deux fois le même moment ne crée qu'un job. Les jobs terminés ou en échec sont gardés (1 000 au plus de chaque) pour le diagnostic.

L'attente entre deux essais dépasse au total les 90 s du verrou de création : un job repris après l'arrêt brutal d'une instance retrouve le verrou libéré. Le détail du traitement est dans [clips.md](clips.md).
