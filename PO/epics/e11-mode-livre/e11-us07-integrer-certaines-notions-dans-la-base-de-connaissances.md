# E11-US07 — Intégrer certaines notions dans la base de connaissances

## Intention utilisateur

En tant qu’utilisateur, je veux utiliser une notion du livre hors du livre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E11-F7 — Intégrer certaines notions dans la base de connaissances |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

L’intégration ajoute la notion dans la structure principale avec lien source.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Livre source | Oui | Source longue préparée pour l’étude. |
| Segment ou notion | Non | Chapitre, passage ou notion du livre concerné. |
| Résultat d’étude | Oui | Structure, parcours, résumé, question, annotation, progression ou intégration. |
| Lien source | Oui | Référence au livre et au passage concerné quand disponible. |

## Règles métier

- L’action “Intégrer certaines notions dans la base de connaissances” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le livre reste identifiable comme source longue.
- Les résultats d’étude restent reliés au livre et au passage concerné.
- L’utilisateur choisit les notions ou chapitres à étudier, intégrer ou ignorer.
- Lecture complète et apprentissage ciblé affichent leur progression séparément.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre un livre préparé.
2. Il choisit “Intégrer certaines notions dans la base de connaissances”.
3. Le système affiche la structure, le passage ou la proposition liée.
4. L’utilisateur étudie, sélectionne, intègre ou annote.
5. La progression ou le rattachement au livre est mis à jour.

## Cas limites

- Si la structure du livre est faible, un découpage simple est proposé.
- Si un passage est illisible, le parcours le signale.
- Si une notion du livre ressemble à une notion existante, le rapprochement est affiché.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Intégrer certaines notions dans la base de connaissances”.
- Le livre ou passage source est identifiable.
- Le résultat d’étude est exploitable.
- La progression ou l’intégration est visible.
