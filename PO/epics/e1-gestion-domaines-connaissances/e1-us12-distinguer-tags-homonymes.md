# E1-US12 — Distinguer les tags homonymes

## Intention utilisateur

En tant qu'utilisateur, je veux distinguer deux tags qui ont le même libellé afin d'éviter de regrouper des contenus qui n'ont pas le même sens.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F5 — Ajouter des tags aux contenus |
| Priorité | P1 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | S3 optionnel pour contextualiser des libellés proches ou ambigus avec les tags existants |

## Définition produit

Un tag homonyme est un tag qui partage le même libellé avec un autre tag, mais qui ne désigne pas forcément le même concept.

Exemple :

| Libellé | Sens possible | Contexte |
|---|---|---|
| Java | Langage de programmation | Informatique |
| Java | Île d'Indonésie | Géographie |
| mémoire | Capacité cognitive | Psychologie |
| mémoire | Composant informatique | Informatique |

Ces tags ne doivent pas être fusionnés uniquement parce que leur libellé est identique.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Distinguer les tags homonymes”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Deux tags peuvent avoir exactement le même libellé.
- Deux tags homonymes restent distincts tant que l'utilisateur ne les fusionne pas explicitement.
- Le produit doit afficher un élément de contexte pour aider à distinguer les tags homonymes.
- Le contexte minimum est la portée du tag.
- La description du tag doit pouvoir préciser le sens.
- Un regroupement transverse utilise le tag exact, pas le libellé seul.
- Si S2 signale une proximité de sens, le résultat est une aide à la décision, pas une décision automatique.

## Informations de distinction attendues

| Information | Utilité |
|---|---|
| Libellé | Nom visible du tag. |
| Portée | Indique si le tag est global, lié à un domaine ou lié à un cours. |
| Description | Clarifie le sens du tag. |
| Nombre de contenus associés | Aide à comprendre l'usage réel du tag. |
| Exemples de contenus associés | Aide à choisir le bon tag quand plusieurs existent. |

## Parcours nominal

1. L'utilisateur crée, cherche ou associe un tag.
2. Le produit détecte qu'un ou plusieurs tags portent le même libellé.
3. Le produit affiche les tags distincts avec leur contexte.
4. L'utilisateur choisit le tag correct ou crée un nouveau tag distinct.
5. Le choix de l'utilisateur est appliqué au contenu concerné.

## Cas limites

- Si deux tags ont le même libellé et la même portée, la description ou les contenus associés doivent permettre de les distinguer.
- Si l'utilisateur ne peut pas déterminer le bon tag, il peut créer un nouveau tag plus contextualisé.
- Si deux tags sont finalement le même concept, l'utilisateur peut les fusionner via E1-US13.
- Si aucune information de contexte n'existe, le produit doit encourager l'ajout d'une description plutôt que fusionner automatiquement.

## Critères d'acceptation

- Le produit autorise deux tags avec le même libellé.
- Le produit ne mélange pas les contenus de deux tags homonymes.
- L'utilisateur peut distinguer les tags homonymes par portée, description ou usages.
- Le filtre par tag reste basé sur le tag exact.
- Une proximité détectée par S2 ne fusionne pas les tags sans action de fusion.
