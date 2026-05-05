# E1-US02 — Modifier un domaine

## Intention utilisateur

En tant qu'utilisateur, je veux modifier un domaine afin de corriger ou préciser l'organisation de ma bibliothèque.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F4 — Modifier, déplacer et supprimer les éléments de connaissance |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Modifier un domaine consiste à changer les informations propres au domaine.

## Données produit attendues

| Donnée | Règle |
|---|---|
| Nom du domaine | Peut être changé si le nouveau nom est valide. |
| Description | Peut être ajoutée, modifiée ou vidée. |
| Objectif général | Peut être ajouté, modifié ou vidé. |

## Règles métier

- Le domaine possède toujours un nom.
- Le nom affiché du domaine correspond au dernier nom valide saisi par l'utilisateur.
- La description et l'objectif général peuvent être renseignés, modifiés ou laissés vides.
- Les modifications valides sont enregistrées automatiquement.
- L'utilisateur doit voir si les dernières modifications sont enregistrées.

## Parcours nominal

1. L'utilisateur ouvre les informations du domaine.
2. Il modifie une ou plusieurs données.
3. Le domaine affiche les nouvelles informations.
4. Les modifications valides sont enregistrées automatiquement.

## Cas limites

- Si le nouveau nom est vide, l'utilisateur voit que le nom doit être renseigné.
- Tant que le nom est invalide, le dernier nom valide reste le nom du domaine.

## Critères d'acceptation

- L'utilisateur peut renommer un domaine.
- L'utilisateur peut modifier sa description et son objectif général.
- Un domaine ne peut pas être enregistré sans nom valide.
- Les modifications valides sont enregistrées sans bouton de confirmation.
- L'utilisateur peut identifier l'état d'enregistrement des modifications.
