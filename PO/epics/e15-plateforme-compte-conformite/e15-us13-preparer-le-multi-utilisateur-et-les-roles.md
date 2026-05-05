# E15-US13 — Préparer le multi-utilisateur et les rôles

## Intention utilisateur

En tant que responsable d’espace, je veux gérer plusieurs utilisateurs.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F13 — Multi-utilisateur et rôles |
| Priorité | P3 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Le multi-utilisateur introduit invitations, rôles et permissions dans un workspace.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Workspace | Oui | Espace pouvant accueillir plusieurs utilisateurs. |
| Utilisateur invité | Non | Personne ajoutée au workspace. |
| Rôle | Oui | Propriétaire, administrateur, membre ou lecteur selon le modèle retenu. |
| Permission | Oui | Actions autorisées pour chaque rôle. |

## Règles métier

- Un workspace partagé possède au moins un propriétaire.
- Chaque utilisateur du workspace a un rôle explicite.
- Les permissions sont affichées de manière compréhensible.
- Une invitation indique le workspace et le rôle proposés.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. Le propriétaire ouvre la gestion du workspace.
2. Il consulte les rôles disponibles.
3. Il prépare ou envoie une invitation.
4. L’invité accepte ou ignore l’invitation.
5. Le workspace affiche les membres et rôles actifs.

## Cas limites

- Si une invitation expire, le propriétaire peut en créer une nouvelle.
- Si le dernier propriétaire veut quitter le workspace, un nouveau propriétaire doit être choisi.
- Si un rôle ne permet pas une action, l’utilisateur voit une explication claire.

## Critères d'acceptation

- Un workspace peut afficher ses membres et rôles.
- Une invitation contient le rôle proposé.
- Les permissions principales sont compréhensibles.
- Le propriétaire peut gérer les accès prévus.
