# E11-US08 — Ajouter des annotations critiques sur le livre

## Intention utilisateur

En tant qu’utilisateur, je veux repérer les passages à nuancer.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E11-F8 — Ajouter des annotations critiques sur le livre |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S4 |

## Définition produit

Les annotations critiques signalent obsolescence, contradiction ou nuance.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Livre source | Oui | Source longue préparée pour l’étude. |
| Segment ou notion | Non | Chapitre, passage ou notion du livre concerné. |
| Résultat d’étude | Oui | Structure, parcours, résumé, question, annotation, progression ou intégration. |
| Lien source | Oui | Référence au livre et au passage concerné quand disponible. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Ajouter des annotations critiques sur le livre” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le livre reste identifiable comme source longue.
- Les résultats d’étude restent reliés au livre et au passage concerné.
- L’utilisateur choisit les notions ou chapitres à étudier, intégrer ou ignorer.
- Lecture complète et apprentissage ciblé affichent leur progression séparément.
- Module externe attendu : S4 fournit la recherche externe, la qualification, la critique ou la proposition d’enrichissement attendue.

## Parcours nominal

1. L’utilisateur ouvre un livre préparé.
2. Il choisit “Ajouter des annotations critiques sur le livre”.
3. Le système affiche la structure, le passage ou la proposition liée.
4. L’utilisateur étudie, sélectionne, intègre ou annote.
5. La progression ou le rattachement au livre est mis à jour.

## Cas limites

- Si la structure du livre est faible, un découpage simple est proposé.
- Si un passage est illisible, le parcours le signale.
- Si une notion du livre ressemble à une notion existante, le rapprochement est affiché.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Ajouter des annotations critiques sur le livre”.
- Le livre ou passage source est identifiable.
- Le résultat d’étude est exploitable.
- La progression ou l’intégration est visible.
- Le résultat utilise la contribution du module externe (S4).
