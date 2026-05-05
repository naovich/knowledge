# E1-US07 — Déplacer un élément de connaissance

## Intention utilisateur

En tant qu'utilisateur, je veux déplacer un élément de connaissance afin de corriger l'organisation de mon cours ou de ma bibliothèque.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F4 — Modifier, déplacer et supprimer les éléments de connaissance |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Déplacer un élément signifie changer son parent ou son ordre parmi les éléments du même niveau.

Le déplacement doit toujours respecter la hiérarchie principale :

1. domaine
2. cours
3. module
4. chapitre
5. section
6. notion

## Déplacements autorisés

| Élément déplacé | Destination autorisée |
|---|---|
| Cours | Un autre domaine |
| Module | Un autre cours |
| Chapitre | Un autre module |
| Section | Un autre chapitre |
| Notion | Une autre section |

## Déplacements non autorisés

| Élément déplacé | Destination refusée |
|---|---|
| Domaine | Un cours, module, chapitre, section ou notion |
| Cours | Un module, chapitre, section ou notion |
| Module | Un domaine, chapitre, section ou notion |
| Chapitre | Un domaine, cours, section ou notion |
| Section | Un domaine, cours, module ou notion |
| Notion | Un domaine, cours, module ou chapitre |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Déplacer un élément de connaissance”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Déplacer un élément déplace aussi ses enfants.
- Déplacer un élément conserve ses tags.
- Déplacer une notion conserve ses liens simples.
- Déplacer une notion conserve ses sources associées.
- Le nom de l'élément déplacé est conservé si aucun homonyme n'existe dans le nouveau parent.
- Si le nouveau parent contient déjà un élément frère au même nom, l'utilisateur choisit un nom différencié avant déplacement.
- Déplacer un élément peut changer son contexte d'affichage dans l'arbre.
- Le nouvel emplacement doit être clairement affiché avant confirmation.
- Un élément ne peut pas être déplacé dans lui-même ni dans l'un de ses descendants.

## Parcours nominal

1. L'utilisateur sélectionne un élément déplaçable.
2. Il choisit une destination compatible.
3. Il voit le nouvel emplacement attendu.
4. Il confirme.
5. L'élément apparaît à son nouvel emplacement.
6. Ses enfants, tags, liens et sources restent conservés.

## Cas limites

- Si la destination choisie n'est pas compatible avec le type d'élément, le déplacement est refusé.
- Si l'utilisateur annule avant confirmation, rien ne change.
- Si le nouveau parent contient déjà un élément frère au même nom, le déplacement demande un nom distinct.
- Si une notion déplacée avait des liens avec des notions de son ancien contexte, les liens restent valides tant que les notions existent.

## Critères d'acceptation

- L'utilisateur peut déplacer un cours vers un autre domaine.
- L'utilisateur peut déplacer un module vers un autre cours.
- L'utilisateur peut déplacer un chapitre vers un autre module.
- L'utilisateur peut déplacer une section vers un autre chapitre.
- L'utilisateur peut déplacer une notion vers une autre section.
- Les déplacements invalides sont empêchés.
- Les enfants d'un élément déplacé suivent cet élément.
- Les tags, liens simples et sources associées sont conservés.
