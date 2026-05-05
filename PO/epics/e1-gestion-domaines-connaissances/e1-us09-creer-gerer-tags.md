# E1-US09 — Créer et gérer des tags

## Intention utilisateur

En tant qu'utilisateur, je veux créer et gérer des tags afin de classer mes contenus en dehors de la hiérarchie principale.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F5 — Ajouter des tags aux contenus |
| Priorité | P1 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | S2 + S3 optionnel pour proposer des tags candidats et les contextualiser avec les tags existants |

## Définition produit

Un tag est une étiquette contextualisée. Il permet de regrouper et retrouver des contenus qui ne sont pas forcément dans le même domaine, cours ou chapitre.

Exemples :

- examen
- à revoir
- algorithme
- grammaire
- entretien

Un tag n'est pas une notion. Une notion est un contenu pédagogique. Un tag est un moyen de classement.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Libellé | Oui | Texte visible du tag. |
| Portée | Oui | Globale, domaine ou cours. |
| Description | Non | Sert à préciser le sens du tag. |
| Couleur ou marqueur visuel | Non | Sert à reconnaître le tag plus vite. |

## Règles métier

- Un tag peut exister sans contenu associé.
- Un tag peut être associé à plusieurs contenus.
- Un tag peut être renommé.
- Un tag peut être supprimé.
- Supprimer un tag retire uniquement l'étiquette des contenus associés.
- Supprimer un tag ne supprime jamais les contenus associés.
- Deux tags peuvent avoir le même libellé s'ils ne désignent pas le même sens ou la même portée.
- Le libellé seul ne suffit pas à identifier un tag.
- L'identité d'un tag dépend de son existence propre, de son libellé, de sa portée et de son sens produit.
- Si S2 est utilisé, il peut signaler des tags proches avant création, mais il ne décide pas seul.

## Parcours nominal

1. L'utilisateur demande à créer un tag.
2. Il renseigne un libellé.
3. Il choisit une portée.
4. Il peut renseigner une description.
5. Il confirme.
6. Le tag devient disponible pour association à des contenus.

## Cas limites

- Si le libellé est vide, le tag n'est pas créé.
- Si un tag proche existe déjà, l'utilisateur peut réutiliser l'existant ou créer un tag distinct.
- Si plusieurs tags proches existent, l'utilisateur doit pouvoir les distinguer par leur portée ou description.
- Si l'utilisateur renomme un tag, les contenus associés restent associés au même tag.
- Si l'utilisateur supprime un tag, les contenus associés restent visibles.

## Critères d'acceptation

- L'utilisateur peut créer un tag avec un libellé et une portée.
- L'utilisateur peut renommer un tag.
- L'utilisateur peut modifier la description d'un tag.
- L'utilisateur peut supprimer un tag.
- La suppression d'un tag ne supprime aucun contenu.
- Le produit permet de distinguer deux tags ayant le même libellé.
- Une suggestion de tag proche ne bloque pas la création d'un tag distinct.
