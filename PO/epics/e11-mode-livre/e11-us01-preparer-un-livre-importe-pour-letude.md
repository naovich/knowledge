# E11-US01 — Préparer un livre importé pour l’étude

## Intention utilisateur

En tant qu’utilisateur, je veux préparer un livre déjà importé.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E11-F1 — Préparer un livre importé pour l’étude (l’import lui-même est géré par E2) |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S1 + S2 + S3 |

## Définition produit

La préparation d’un livre s’appuie sur trois étapes : S1 prépare la source longue, S2 extrait les éléments sémantiques agnostiques, S3 produit le parcours d’étude contextualisé.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Livre source | Oui | Source longue préparée pour l’étude. |
| Segment ou notion | Non | Chapitre, passage ou notion du livre concerné. |
| Résultat d’étude | Oui | Structure, parcours, résumé, question, annotation, progression ou intégration. |
| Lien source | Oui | Référence au livre et au passage concerné quand disponible. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Préparer un livre importé pour l’étude” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le livre reste identifiable comme source longue.
- Les résultats d’étude restent reliés au livre et au passage concerné.
- L’utilisateur choisit les notions ou chapitres à étudier, intégrer ou ignorer.
- Lecture complète et apprentissage ciblé affichent leur progression séparément.
- Modules externes attendus : S1 fournit la préparation documentaire ; S2 fournit résumé, idées clés et notions candidates ; S3 fournit le parcours d’étude contextualisé.

## Parcours nominal

1. L’utilisateur ouvre un livre préparé.
2. Il choisit “Préparer un livre importé pour l’étude”.
3. Le système affiche la structure, le passage ou la proposition liée.
4. L’utilisateur étudie, sélectionne, intègre ou annote.
5. La progression ou le rattachement au livre est mis à jour.

## Cas limites

- Si la structure du livre est faible, un découpage simple est proposé.
- Si un passage est illisible, le parcours le signale.
- Si une notion du livre ressemble à une notion existante, le rapprochement est affiché.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Préparer un livre importé pour l’étude”.
- Le livre ou passage source est identifiable.
- Le résultat d’étude est exploitable.
- La progression ou l’intégration est visible.
- Le résultat utilise la contribution des modules externes S1, S2 et S3.
