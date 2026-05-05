# E7-US10 — Détecter l’oubli

## Intention utilisateur

En tant qu’utilisateur, je veux être alerté avant d’oublier.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E7-F10 — Détection d’oubli |
| Priorité | P1 |
| Statut détaillé | Découpé pour tickets |
| Module externe | Aucun |

## Définition produit

La détection d’oubli repère baisse de résultat, absence longue ou erreurs répétées.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Notion ciblée | Oui | Notion ou groupe de notions concerné par la révision. |
| Raison de révision | Oui | Fragilité, oubli probable, échéance, entretien ou objectif. |
| Support de révision | Oui | Planning, flashcard, question ouverte, session orale ou plan avant examen. |
| Résultat | Non | Réponse, auto-évaluation, score ou prochaine date. |

## Règles métier

- L’action “Détecter l’oubli” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Chaque recommandation de révision affiche une raison compréhensible.
- Une session de révision produit un résultat ou une auto-évaluation.
- Les réponses et dates de révision sont historisées.
- La prochaine étape de révision est proposée après la session.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. Le système identifie les notions concernées.
2. L’utilisateur ouvre “Détecter l’oubli”.
3. La session ou vue de révision affiche raison et support.
4. L’utilisateur révise ou répond.
5. Le système historise le résultat et propose la prochaine étape.

## Cas limites

- Si aucune notion n’est à revoir, la vue affiche un état vide utile.
- Si l’utilisateur reporte, une nouvelle date est proposée.
- Si un résultat est faible, la notion peut remonter en priorité.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Détecter l’oubli”.
- La raison de révision est visible.
- La session produit un résultat ou une décision.
- La prochaine étape est proposée.
