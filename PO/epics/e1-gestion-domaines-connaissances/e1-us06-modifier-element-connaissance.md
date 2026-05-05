# E1-US06 — Modifier un élément de connaissance

## Intention utilisateur

En tant qu'utilisateur, je veux modifier un élément de connaissance afin de corriger, préciser ou faire évoluer ma structure d'apprentissage.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F4 — Modifier, déplacer et supprimer les éléments de connaissance |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Un élément de connaissance désigne un domaine, cours, module, chapitre, section ou notion.

Modifier un élément signifie changer les informations propres à cet élément.

## Données produit attendues

| Type | Données modifiables |
|---|---|
| Domaine | Nom, description, objectif général |
| Cours | Nom, description, objectif d'apprentissage, niveau cible |
| Module | Nom, description, objectif |
| Chapitre | Nom, description, objectif |
| Section | Nom, description |
| Notion | Nom, contenu éditorial, définition courte, explication, structure interne de lecture, exemple, piège ou confusion, sources associées |

## Règles métier

- Le nom reste obligatoire pour chaque type d'élément.
- Les données modifiables dépendent du type d'élément.
- Une notion peut être modifiée dans un éditeur riche.
- L'éditeur de notion permet de modifier, ajouter, supprimer et réordonner les blocs internes du contenu.
- Les blocs internes d'une notion peuvent être des paragraphes, titres, sous-titres, listes, exemples, points d'attention et citations ou extraits de source.
- Les modifications valides sont enregistrées automatiquement.
- L'utilisateur doit voir si les dernières modifications sont enregistrées.

## Parcours nominal

1. L'utilisateur ouvre un élément de connaissance.
2. Il demande à modifier ses informations.
3. Il change une ou plusieurs données autorisées.
4. L'élément affiche les nouvelles informations.
5. Les modifications valides sont enregistrées automatiquement.

## Cas limites

- Si un nom obligatoire devient vide, l'utilisateur voit que le nom doit être renseigné.
- Tant que le nom est invalide, le dernier nom valide reste le nom de l'élément.

## Critères d'acceptation

- L'utilisateur peut modifier les informations autorisées d'un domaine.
- L'utilisateur peut modifier les informations autorisées d'un cours.
- L'utilisateur peut modifier les informations autorisées d'un module, chapitre ou section.
- L'utilisateur peut modifier les informations autorisées d'une notion.
- L'utilisateur peut éditer et réordonner les blocs internes d'une notion.
- Un élément ne peut pas être enregistré sans nom valide.
- Les modifications valides sont enregistrées sans bouton de confirmation.
- L'utilisateur peut identifier l'état d'enregistrement des modifications.
