# E15-US04 — Gérer mes données personnelles

## Intention utilisateur

En tant qu’utilisateur, je veux consulter et modifier mon profil.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F4 — Gestion des données personnelles |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

La gestion affiche les données personnelles et les champs modifiables.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Profil | Oui | Nom, email, langue, préférences de communication ou informations autorisées. |
| Donnée modifiée | Non | Champ que l’utilisateur souhaite mettre à jour. |
| Vérification | Oui si sensible | Contrôle requis pour email ou mot de passe. |
| Confirmation | Oui | Retour visible après modification sensible. |

## Règles métier

- L’utilisateur peut consulter les données personnelles liées à son compte.
- Les données modifiables sont clairement distinguées des données seulement consultables.
- Le changement d’email demande une vérification de la nouvelle adresse.
- Une modification sensible déclenche une confirmation visible.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre son profil.
2. Le système affiche les données personnelles disponibles.
3. L’utilisateur modifie un champ autorisé.
4. Le système applique la vérification nécessaire.
5. La modification validée est visible dans le profil.

## Cas limites

- Si une valeur est invalide, le champ concerné est signalé.
- Si la vérification email reste en attente, l’ancien email reste identifiable comme adresse active.
- Si l’utilisateur annule l’édition, la valeur précédente reste affichée.

## Critères d'acceptation

- L’utilisateur peut consulter son profil.
- L’utilisateur peut modifier les champs autorisés.
- Les modifications sensibles sont confirmées.
- Le profil affiche l’état à jour.
