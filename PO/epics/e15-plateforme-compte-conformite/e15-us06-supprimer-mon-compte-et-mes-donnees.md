# E15-US06 — Supprimer mon compte et mes données

## Intention utilisateur

En tant qu’utilisateur, je veux effacer mon compte.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F6 — Suppression du compte et des données |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

La suppression efface les données selon un processus confirmé.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Compte concerné | Oui | Compte actuellement authentifié. |
| Périmètre supprimé | Oui | Données personnelles, workspace et données pédagogiques associées. |
| Confirmation explicite | Oui | Action volontaire avant lancement de la suppression. |
| Statut de suppression | Oui | Demandée, en délai de grâce, effective ou annulée selon le processus retenu. |

## Règles métier

- La suppression demande une confirmation explicite.
- Le périmètre supprimé est affiché avant confirmation.
- Un délai de grâce peut permettre d’annuler la demande si cette règle est retenue.
- Les données conservées pour obligation légale sont listées clairement quand elles existent.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre la gestion du compte.
2. Il demande la suppression.
3. Le système affiche le périmètre et les conséquences.
4. L’utilisateur confirme explicitement.
5. Le système affiche le statut de suppression et la confirmation finale.

## Cas limites

- Si l’utilisateur annule avant confirmation, la demande est abandonnée.
- Si un délai de grâce existe, l’utilisateur voit la date de suppression effective.
- Si certaines données légales sont conservées, leur nature est indiquée.

## Critères d'acceptation

- L’utilisateur peut demander la suppression du compte.
- Le périmètre supprimé est visible avant confirmation.
- La confirmation explicite est obligatoire.
- Le statut final de suppression est consultable ou confirmé.
