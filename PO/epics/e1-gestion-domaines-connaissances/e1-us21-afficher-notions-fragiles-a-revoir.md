# E1-US21 — Afficher les notions fragiles ou à revoir

## Intention utilisateur

En tant qu'utilisateur, je veux voir les notions fragiles ou à revoir afin d'identifier rapidement les apprentissages qui demandent mon attention.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F10 — Afficher les notions fragiles ou à revoir |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |
| Dépendances produit | E10 — Maîtrise et progression ; E7 — Révision espacée |

## Définition produit

Une notion fragile est une notion dont l'état de maîtrise est faible ou en baisse selon E10.

Une notion à revoir est une notion que l'utilisateur doit réviser selon les règles de planification de E7.

E1 affiche ces informations dans la structure et les vues de navigation. E1 ne décide pas seul qu'une notion est fragile ou à revoir.

## Informations affichables

| Information | Source produit | Règle |
|---|---|---|
| Statut fragile | E10 | Affiché si E10 marque la notion comme fragile. |
| Statut à revoir | E7 | Affiché si E7 planifie une révision. |
| Date ou priorité de révision | E7 | Affichée si disponible. |
| Score ou état de maîtrise | E10 | Affiché si disponible. |
| Contexte de la notion | E1 | Domaine, cours, module, chapitre et section. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Afficher les notions fragiles ou à revoir”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- E1 peut afficher une liste de notions fragiles.
- E1 peut afficher une liste de notions à revoir.
- Une notion peut être à la fois fragile et à revoir.
- Une notion fragile n'est pas forcément planifiée pour révision immédiate.
- Une notion à revoir n'est pas forcément fragile.
- E1 ne calcule pas la fragilité.
- E1 ne planifie pas les révisions.
- Les notions supprimées de la bibliothèque active ne doivent pas apparaître dans cette vue.
- Les notions doivent afficher leur contexte pour éviter toute ambiguïté entre homonymes.

## Parcours nominal

1. L'utilisateur ouvre une vue de progression, un arbre ou une vue dédiée aux notions à revoir.
2. Le produit affiche les notions marquées fragiles par E10.
3. Le produit affiche les notions à revoir fournies par E7.
4. L'utilisateur peut ouvrir une notion depuis la liste ou l'arbre.
5. L'utilisateur peut comprendre pourquoi la notion demande son attention grâce au statut affiché.

## Cas limites

- Si aucune notion fragile n'existe, le produit affiche un état vide explicite.
- Si aucune notion n'est à revoir, le produit affiche un état vide explicite.
- Si E7 n'est pas disponible, les notions fragiles issues de E10 peuvent rester affichées.
- Si E10 n'est pas disponible, les notions à revoir issues de E7 peuvent rester affichées.
- Si une notion porte le même nom qu'une autre, son contexte hiérarchique doit être visible.

## Critères d'acceptation

- L'utilisateur peut voir les notions fragiles quand E10 en fournit.
- L'utilisateur peut voir les notions à revoir quand E7 en fournit.
- Une notion peut afficher simultanément les statuts fragile et à revoir.
- Chaque notion affichée possède un contexte hiérarchique clair.
- L'utilisateur peut ouvrir une notion depuis la vue.
- E1 ne calcule pas la fragilité.
- E1 ne planifie pas les révisions.

