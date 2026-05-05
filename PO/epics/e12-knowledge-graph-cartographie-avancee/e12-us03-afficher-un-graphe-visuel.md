# E12-US03 — Afficher un graphe visuel

## Intention utilisateur

En tant qu’utilisateur, je veux visualiser mes connaissances en réseau.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E12-F3 — Afficher un graphe visuel |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Le graphe affiche nœuds, relations typées, filtres et navigation.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Nœud ou notion | Oui | Concept représenté ou consulté dans le graphe. |
| Relation | Non | Lien entre deux notions, typé ou justifié. |
| Type ou état | Oui | Prérequis, dépendance, contradiction, approfondissement, source, évaluation ou trou. |
| Justification | Non | Source, évaluation ou raison expliquant le lien. |

## Règles métier

- L’action “Afficher un graphe visuel” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Les relations affichées ont un type ou un statut compréhensible.
- Les prérequis fragiles ou manquants sont visibles.
- Une relation peut afficher sa source ou son évaluation justificative.
- Les vues de graphe peuvent être filtrées par type de relation.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre une notion ou la vue graphe.
2. Il choisit “Afficher un graphe visuel”.
3. Le système affiche les nœuds, relations ou prérequis concernés.
4. L’utilisateur filtre, consulte ou navigue.
5. Il lance une action d’apprentissage, de révision ou de consultation de source.

## Cas limites

- Si aucune relation n’existe, la vue affiche un état vide utile.
- Si une relation est incertaine, son statut est visible.
- Si le graphe est dense, les filtres réduisent l’affichage.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Afficher un graphe visuel”.
- Les nœuds ou relations concernés sont visibles.
- Le type ou statut est compréhensible.
- La navigation ou justification est disponible quand elle existe.
