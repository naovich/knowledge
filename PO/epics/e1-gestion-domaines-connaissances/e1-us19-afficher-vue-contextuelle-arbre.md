# E1-US19 — Afficher une vue contextuelle de l'arbre

## Intention utilisateur

En tant qu'utilisateur, je veux afficher une partie précise de l'arbre afin de me concentrer sur un domaine, un cours, un module ou un chapitre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F8 — Afficher un arbre de progression des connaissances |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Une vue contextuelle est une vue centrée sur une partie de l'arbre global.

Elle affiche un sous-ensemble de la hiérarchie existante.

## Contextes autorisés

| Contexte choisi | Contenu affiché |
|---|---|
| Domaine | Cours, modules, chapitres, sections et notions du domaine. |
| Cours | Modules, chapitres, sections et notions du cours. |
| Module | Chapitres, sections et notions du module. |
| Chapitre | Sections et notions du chapitre. |
| Section | Notions de la section. |
| Notion | Détail de la notion, pas une nouvelle branche. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Afficher une vue contextuelle de l'arbre”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- La vue contextuelle respecte toujours la hiérarchie E1.
- La vue contextuelle affiche uniquement le périmètre choisi.
- La vue contextuelle doit permettre de revenir au parent ou à l'arbre global.
- La vue contextuelle peut afficher les informations de maîtrise fournies par E10.
- La vue contextuelle peut afficher les indicateurs fragiles ou à revoir fournis par E10 ou E7.

## Parcours nominal

1. L'utilisateur ouvre un domaine, cours, module, chapitre ou section.
2. Il choisit de voir l'arbre centré sur ce contexte.
3. Le produit affiche uniquement la branche concernée.
4. L'utilisateur peut descendre dans les niveaux enfants.
5. L'utilisateur peut revenir au parent ou à l'arbre global.

## Cas limites

- Si le contexte choisi est vide, l'utilisateur voit un état vide lié à ce contexte.
- Si le contexte choisi a été supprimé, la vue ne doit plus être accessible comme branche active.
- Si la maîtrise n'est pas disponible, la vue reste affichable.
- Si une notion est sélectionnée, le produit affiche son détail plutôt qu'un arbre vide artificiel.

## Critères d'acceptation

- L'utilisateur peut afficher une vue centrée sur un domaine.
- L'utilisateur peut afficher une vue centrée sur un cours.
- L'utilisateur peut afficher une vue centrée sur un module.
- L'utilisateur peut afficher une vue centrée sur un chapitre.
- L'utilisateur peut afficher une vue centrée sur une section.
- L'utilisateur peut revenir à un niveau parent.
- La vue contextuelle affiche un sous-ensemble de la hiérarchie existante.
