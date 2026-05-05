# E12-US06 — Proposer un parcours selon les prérequis

## Intention utilisateur

En tant qu’utilisateur, je veux apprendre dans le bon ordre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E12-F6 — Proposer un parcours selon les prérequis |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Le parcours ordonne les notions selon dépendances et maîtrise actuelle.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Nœud ou notion | Oui | Concept représenté ou consulté dans le graphe. |
| Relation | Non | Lien entre deux notions, typé ou justifié. |
| Type ou état | Oui | Prérequis, dépendance, contradiction, approfondissement, source, évaluation ou trou. |
| Justification | Non | Source, évaluation ou raison expliquant le lien. |

## Règles métier

- L’action “Proposer un parcours selon les prérequis” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Les relations affichées ont un type ou un statut compréhensible.
- Les prérequis fragiles ou manquants sont visibles.
- Une relation peut afficher sa source ou son évaluation justificative.
- Les vues de graphe peuvent être filtrées par type de relation.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre une notion ou la vue graphe.
2. Il choisit “Proposer un parcours selon les prérequis”.
3. Le système affiche les nœuds, relations ou prérequis concernés.
4. L’utilisateur filtre, consulte ou navigue.
5. Il lance une action d’apprentissage, de révision ou de consultation de source.

## Cas limites

- Si aucune relation n’existe, la vue affiche un état vide utile.
- Si une relation est incertaine, son statut est visible.
- Si le graphe est dense, les filtres réduisent l’affichage.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Proposer un parcours selon les prérequis”.
- Les nœuds ou relations concernés sont visibles.
- Le type ou statut est compréhensible.
- La navigation ou justification est disponible quand elle existe.
