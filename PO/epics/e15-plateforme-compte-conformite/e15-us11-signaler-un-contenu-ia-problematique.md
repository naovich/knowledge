# E15-US11 — Signaler un contenu IA problématique

## Intention utilisateur

En tant qu’utilisateur, je veux signaler une réponse problématique.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F11 — Modération et signalement de contenu IA |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Le signalement remonte une réponse inexacte, dangereuse, inappropriée ou hors sujet.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu signalé | Oui | Réponse, génération, correction, enrichissement ou média IA concerné. |
| Motif | Oui | Inexact, dangereux, inapproprié, hors sujet, biaisé ou autre motif proposé. |
| Commentaire | Non | Précision libre de l’utilisateur. |
| Statut du signalement | Oui | Envoyé, pris en compte ou clôturé selon le processus retenu. |

## Règles métier

- Un signalement est lié au contenu IA exact concerné.
- L’utilisateur choisit un motif compréhensible.
- Le commentaire libre permet d’ajouter du contexte.
- Le contenu signalé reste identifiable pour analyse qualité ou modération.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre une réponse ou génération IA.
2. Il choisit l’action de signalement.
3. Il sélectionne un motif et ajoute un commentaire si nécessaire.
4. Le système enregistre le signalement.
5. L’utilisateur voit une confirmation.

## Cas limites

- Si le contenu signalé a été supprimé, le signalement indique le contenu indisponible.
- Si le motif choisi est autre, un commentaire peut être demandé.
- Si l’envoi échoue, l’utilisateur peut réessayer.

## Critères d'acceptation

- L’utilisateur peut signaler un contenu IA.
- Le motif est obligatoire.
- Le contenu concerné est lié au signalement.
- L’utilisateur reçoit une confirmation de prise en compte.
