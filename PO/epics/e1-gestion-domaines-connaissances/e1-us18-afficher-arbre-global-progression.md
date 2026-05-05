# E1-US18 — Afficher l'arbre global de progression

## Intention utilisateur

En tant qu'utilisateur, je veux voir l'arbre global de ma bibliothèque afin de comprendre l'organisation complète de mes connaissances.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F8 — Afficher un arbre de progression des connaissances |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

L'arbre global de progression est la représentation hiérarchique de toute la bibliothèque de l'utilisateur.

Il part des domaines et descend jusqu'aux notions.

## Niveaux affichés

| Niveau | Affiché dans l'arbre global |
|---|---:|
| Bibliothèque | Oui, comme racine conceptuelle |
| Domaine | Oui |
| Cours | Oui |
| Module | Oui |
| Chapitre | Oui |
| Section | Oui |
| Notion | Oui |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Afficher l'arbre global de progression”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- L'arbre global respecte la hiérarchie E1.
- L'arbre global peut afficher plusieurs domaines.
- Une notion est toujours le niveau le plus fin affiché.
- Un domaine vide peut être affiché.
- Un cours vide peut être affiché.
- L'ordre des éléments respecte l'ordre défini par l'utilisateur.
- L'arbre global peut afficher des informations de maîtrise fournies par E10.
- L'arbre global ne calcule pas la maîtrise.
- L'arbre global n'est pas la carte gamifiée E14.

## Informations attendues par nœud

| Information | Règle |
|---|---|
| Nom | Toujours affiché. |
| Type d'élément | Visible ou compréhensible par le contexte. |
| Position hiérarchique | Visible par l'organisation de l'arbre. |
| État de maîtrise | Affiché si disponible via E10. |
| Pourcentage de maîtrise | Affiché si disponible et pertinent via E10. |
| Indicateur fragile ou à revoir | Affiché si disponible via E10 ou E7. |

## Parcours nominal

1. L'utilisateur ouvre sa bibliothèque.
2. Il choisit la vue arbre global.
3. Le produit affiche les domaines.
4. L'utilisateur peut déplier les niveaux jusqu'aux notions.
5. L'utilisateur peut sélectionner un nœud pour ouvrir l'élément correspondant.

## Cas limites

- Si la bibliothèque est vide, l'arbre affiche un état vide invitant à créer un domaine.
- Si un domaine ne contient aucun cours, il apparaît comme domaine vide.
- Si un cours ne contient aucun module, il apparaît comme cours vide.
- Si les données de maîtrise ne sont pas disponibles, l'arbre reste affichable sans maîtrise.

## Critères d'acceptation

- L'utilisateur peut afficher l'arbre global.
- L'arbre global affiche les domaines de la bibliothèque.
- L'utilisateur peut naviguer jusqu'aux notions.
- L'ordre des éléments correspond à l'ordre défini par l'utilisateur.
- L'utilisateur peut ouvrir un élément depuis l'arbre.
- Les données de maîtrise affichées proviennent de E10.
- L'arbre reste utilisable même sans donnée de maîtrise.

