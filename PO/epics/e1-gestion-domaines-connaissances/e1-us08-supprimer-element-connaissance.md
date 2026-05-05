# E1-US08 — Supprimer un élément de connaissance

## Intention utilisateur

En tant qu'utilisateur, je veux supprimer un élément de connaissance afin de retirer de ma bibliothèque un contenu inutile, erroné ou obsolète.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F4 — Modifier, déplacer et supprimer les éléments de connaissance |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Supprimer un élément signifie le retirer de la bibliothèque active. L'élément supprimé n'est plus visible dans les vues de structure, de navigation, d'arbre ou de cartographie.

## Effets attendus par type

| Élément supprimé | Effet produit attendu |
|---|---|
| Domaine | Le domaine et tous ses cours ne sont plus visibles dans la bibliothèque active. |
| Cours | Le cours et toute sa structure ne sont plus visibles dans le domaine. |
| Module | Le module et ses chapitres ne sont plus visibles dans le cours. |
| Chapitre | Le chapitre et ses sections ne sont plus visibles dans le module. |
| Section | La section et ses notions ne sont plus visibles dans le chapitre. |
| Notion | La notion n'est plus visible dans la section, l'arbre, les tags et la cartographie. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Supprimer un élément de connaissance”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Toute suppression demande une confirmation explicite.
- Si l'élément contient des enfants, l'utilisateur doit être informé des types de contenus affectés.
- Supprimer un élément parent retire aussi ses enfants de la bibliothèque active.
- Supprimer une notion retire ses liens simples visibles.
- Supprimer une notion retire son association visible aux tags.
- Supprimer un élément ne supprime pas les sources importées d'origine.
- Supprimer un élément ne supprime pas le compte utilisateur.
- Supprimer un élément ne doit pas être présenté comme une action de nettoyage RGPD.
- Une suppression confirmée doit avoir un résultat visible immédiatement dans les vues E1.

## Parcours nominal

1. L'utilisateur demande à supprimer un élément.
2. Le système indique le type d'élément concerné.
3. Si l'élément contient des enfants, le système indique que ces enfants seront aussi retirés de la bibliothèque active.
4. L'utilisateur confirme explicitement.
5. L'élément disparaît des vues actives.
6. Les vues dépendantes n'affichent plus l'élément supprimé.

## Cas limites

- Si l'utilisateur annule la confirmation, rien n'est supprimé.
- Si une notion supprimée était liée à une autre notion, le lien n'apparaît plus dans la cartographie.
- Si un tag n'était utilisé que par le contenu supprimé, le tag peut rester disponible comme tag existant.
- Si une section devient vide après suppression d'une notion, la section reste visible.
- Si un chapitre devient vide après suppression d'une section, le chapitre reste visible.

## Critères d'acceptation

- L'utilisateur peut supprimer chaque type d'élément E1 après confirmation.
- La suppression d'un parent retire ses descendants des vues actives.
- Les sources importées ne sont pas supprimées par cette action.
- Les liens simples d'une notion supprimée ne sont plus visibles.
- Les tags ne suppriment jamais les contenus eux-mêmes.
- Les vues E1 reflètent immédiatement la suppression.

