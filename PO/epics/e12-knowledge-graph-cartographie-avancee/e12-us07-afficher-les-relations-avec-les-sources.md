# E12-US07 — Afficher les relations avec les sources

## Intention utilisateur

En tant qu’utilisateur, je veux savoir ce qui justifie une relation.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E12-F7 — Afficher les relations avec les sources |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Une relation peut être reliée à document, livre, page, passage ou origine IA.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Nœud ou notion | Oui | Concept représenté ou consulté dans le graphe. |
| Relation | Non | Lien entre deux notions, typé ou justifié. |
| Type ou état | Oui | Prérequis, dépendance, contradiction, approfondissement, source, évaluation ou trou. |
| Justification | Non | Source, évaluation ou raison expliquant le lien. |

## Règles métier

- L’action “Afficher les relations avec les sources” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Les relations affichées ont un type ou un statut compréhensible.
- Les prérequis fragiles ou manquants sont visibles.
- Une relation peut afficher sa source ou son évaluation justificative.
- Les vues de graphe peuvent être filtrées par type de relation.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre une notion ou la vue graphe.
2. Il choisit “Afficher les relations avec les sources”.
3. Le système affiche les nœuds, relations ou prérequis concernés.
4. L’utilisateur filtre, consulte ou navigue.
5. Il lance une action d’apprentissage, de révision ou de consultation de source.

## Cas limites

- Si aucune relation n’existe, la vue affiche un état vide utile.
- Si une relation est incertaine, son statut est visible.
- Si le graphe est dense, les filtres réduisent l’affichage.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Afficher les relations avec les sources”.
- Les nœuds ou relations concernés sont visibles.
- Le type ou statut est compréhensible.
- La navigation ou justification est disponible quand elle existe.
