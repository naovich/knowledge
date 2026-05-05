# E7-US08 — Réviser en mode entretien long terme

## Intention utilisateur

En tant qu’utilisateur, je veux maintenir mes connaissances.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E7-F8 — Mode entretien long terme |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S3 optionnel |

## Définition produit

L’entretien long terme espace les révisions des notions importantes.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Notion ciblée | Oui | Notion ou groupe de notions concerné par la révision. |
| Raison de révision | Oui | Fragilité, oubli probable, échéance, entretien ou objectif. |
| Support de révision | Oui | Planning, flashcard, question ouverte, session orale ou plan avant examen. |
| Résultat | Non | Réponse, auto-évaluation, score ou prochaine date. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Réviser en mode entretien long terme” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Chaque recommandation de révision affiche une raison compréhensible.
- Une session de révision produit un résultat ou une auto-évaluation.
- Les réponses et dates de révision sont historisées.
- La prochaine étape de révision est proposée après la session.
- Module externe optionnel : S3 fournit la génération, reformulation, correction ou structuration pédagogique attendue. Les suggestions du module sont affichées comme aide quand elles sont disponibles.

## Parcours nominal

1. Le système identifie les notions concernées.
2. L’utilisateur ouvre “Réviser en mode entretien long terme”.
3. La session ou vue de révision affiche raison et support.
4. L’utilisateur révise ou répond.
5. Le système historise le résultat et propose la prochaine étape.

## Cas limites

- Si aucune notion n’est à revoir, la vue affiche un état vide utile.
- Si l’utilisateur reporte, une nouvelle date est proposée.
- Si un résultat est faible, la notion peut remonter en priorité.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Réviser en mode entretien long terme”.
- La raison de révision est visible.
- La session produit un résultat ou une décision.
- La prochaine étape est proposée.
- Les suggestions du module externe (S3 optionnel) sont affichées comme aide quand elles existent.
