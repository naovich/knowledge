# E15-US07 — Recevoir des notifications de révision

## Intention utilisateur

En tant qu’utilisateur, je veux être rappelé de mes révisions.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F7 — Notifications de révision (email, push, in-app) |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Les notifications activent le planning par email, push ou message in-app.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Canal | Oui | Email, push, web push ou in-app selon disponibilité. |
| Préférence utilisateur | Oui | Canal activé, fréquence et fenêtre horaire. |
| Révision concernée | Oui | Session ou notions issues du planning de révision. |
| Lien d’action | Oui | Accès direct à la session ou aux préférences de notification. |

## Règles métier

- Chaque canal peut être activé ou désactivé selon les préférences disponibles.
- La notification se base sur le planning de révision.
- La fréquence et la fenêtre horaire sont respectées.
- L’utilisateur peut gérer ses préférences depuis la notification ou son espace.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur configure ses préférences.
2. Le planning de révision identifie une session à rappeler.
3. Le système prépare la notification selon le canal activé.
4. L’utilisateur reçoit le message.
5. Il ouvre la révision ou ajuste ses préférences.

## Cas limites

- Si aucun canal n’est activé, aucune notification de révision n’est envoyée.
- Si la fenêtre horaire est dépassée, la notification attend le prochain créneau valide.
- Si une révision est terminée avant l’envoi, la notification est annulée ou mise à jour.

## Critères d'acceptation

- L’utilisateur peut gérer ses canaux de notification.
- Une notification correspond à une révision réelle.
- La notification ouvre la session concernée.
- L’utilisateur peut ajuster ou désactiver les notifications.
