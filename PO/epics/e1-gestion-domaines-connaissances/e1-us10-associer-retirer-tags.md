# E1-US10 — Associer et retirer des tags

## Intention utilisateur

En tant qu'utilisateur, je veux associer ou retirer des tags sur mes contenus afin de les classer selon mes propres critères.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F5 — Ajouter des tags aux contenus |
| Priorité | P1 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Associer un tag consiste à relier un tag existant ou nouvellement créé à un contenu taggable.

Retirer un tag consiste à supprimer l'association entre un contenu et un tag précis. Le contenu et le tag restent disponibles dans leurs espaces respectifs.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu taggable | Oui | Domaine, cours, module, chapitre, section, notion, fiche ou note exposée comme contenu taggable. |
| Tag choisi | Oui | Tag existant ou tag créé au moment de l'association. |
| Association tag-contenu | Oui | Lien entre le contenu et l'identité exacte du tag. |
| Contexte du tag | Oui si homonyme | Portée ou description permettant de distinguer deux tags au même libellé. |

## Contenus taggables

| Type de contenu | Taggable dans E1 |
|---|---:|
| Domaine | Oui |
| Cours | Oui |
| Module | Oui |
| Chapitre | Oui |
| Section | Oui |
| Notion | Oui |
| Fiche produite par une autre épique | Oui, si elle est exposée comme contenu taggable |
| Note personnelle produite par une autre épique | Oui, si elle est exposée comme contenu taggable |

## Règles métier

- Un contenu peut avoir zéro, un ou plusieurs tags.
- Un même tag peut être associé à plusieurs contenus.
- Le contenu garde son emplacement quand un tag est associé.
- Le contenu et le tag restent disponibles quand une association est retirée.
- Un contenu possède une seule association active avec un même tag exact.
- Deux tags ayant le même libellé mais des identités différentes peuvent être associés au même contenu si l'utilisateur les choisit explicitement.
- Les tags associés à un contenu doivent être visibles depuis ce contenu.
- Un tag associé à une notion doit rester associé si la notion est déplacée.

## Parcours nominal d'association

1. L'utilisateur ouvre un contenu taggable.
2. Il demande à ajouter un tag.
3. Il choisit un tag existant ou crée un nouveau tag.
4. Il confirme l'association.
5. Le tag apparaît sur le contenu.

## Parcours nominal de retrait

1. L'utilisateur ouvre un contenu taggé.
2. Il demande à retirer un tag.
3. Il confirme ou valide l'action selon le niveau de risque choisi par le produit.
4. Le tag disparaît du contenu.
5. Le contenu reste visible.
6. Le tag reste disponible pour d'autres contenus.

## Cas limites

- Si aucun tag n'existe, l'utilisateur peut créer un tag avant association.
- Si le contenu possède déjà le tag exact, l'association existante est affichée.
- Si plusieurs tags ont le même libellé, l'utilisateur doit pouvoir choisir le bon tag grâce à la portée ou description.
- Si un contenu est supprimé, ses associations de tags ne sont plus affichées dans la bibliothèque active.

## Critères d'acceptation

- L'utilisateur peut associer un tag à chaque type de contenu taggable.
- L'utilisateur peut retirer un tag d'un contenu.
- Un contenu peut afficher plusieurs tags.
- Un tag retiré d'un contenu reste disponible ailleurs.
- Un contenu déplacé conserve ses tags.
- Le produit empêche la double association du même tag exact au même contenu.
