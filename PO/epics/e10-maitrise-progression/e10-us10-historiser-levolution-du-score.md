# E10-US10 — Historiser l’évolution du score

## Intention utilisateur

En tant qu’utilisateur, je veux voir l’évolution dans le temps.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E10-F10 — Historiser l’évolution du score |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | Aucun |

## Définition produit

L’historique conserve changements de score, état et événements importants.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu concerné | Oui | Notion, chapitre, cours ou domaine. |
| Niveau cible | Oui | Référence utilisée pour interpréter score, pourcentage ou état. |
| Valeur de maîtrise | Oui | Score, niveau, pourcentage, état, agrégation ou historique. |
| Événement source | Non | Lecture, révision, évaluation ou correction ayant influencé la valeur. |

## Règles métier

- L’action “Historiser l’évolution du score” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- La valeur de maîtrise est interprétée par rapport au niveau cible actuel.
- Les états qualitatifs doivent être compréhensibles sans calcul.
- Les agrégations restent explicables depuis les notions qui les composent.
- Les évolutions significatives sont conservées dans l’historique.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. Un événement d’apprentissage ou d’évaluation existe.
2. Le système applique ou affiche “Historiser l’évolution du score”.
3. L’utilisateur consulte la valeur, le niveau cible et l’état.
4. Il ouvre le détail ou l’historique si besoin.
5. Il choisit une action de suite : apprendre, réviser, évaluer ou continuer.

## Cas limites

- Si aucune activité n’existe, le contenu est non commencé.
- Si les données sont insuffisantes, l’état affiche une confiance limitée.
- Si le niveau cible change, les affichages utilisent le nouveau référentiel.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Historiser l’évolution du score”.
- La valeur de maîtrise est visible.
- Le niveau cible utilisé est identifiable.
- Le détail ou historique explique la progression.
