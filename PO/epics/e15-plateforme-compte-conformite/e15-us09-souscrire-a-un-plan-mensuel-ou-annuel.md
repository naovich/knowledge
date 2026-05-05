# E15-US09 — Souscrire à un plan mensuel ou annuel

## Intention utilisateur

En tant qu’utilisateur, je veux un abonnement simple.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F9 — Plans d’abonnement mensuel et annuel |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Les plans proposent période mensuelle ou annuelle, renouvellement et résiliation.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Plan choisi | Oui | Mensuel ou annuel. |
| Prix et période | Oui | Montant, durée couverte et date de renouvellement. |
| Statut d’abonnement | Oui | Actif, en essai, résilié à échéance ou expiré. |
| Action de gestion | Oui | Souscrire, changer, consulter ou résilier. |

## Règles métier

- L’abonnement proposé est mensuel ou annuel.
- Le renouvellement automatique est visible avant souscription.
- La résiliation conserve l’accès jusqu’à la fin de la période payée.
- Aucun compteur de consommation par action n’est affiché dans le modèle simple.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre la vue abonnement.
2. Il choisit un plan mensuel ou annuel.
3. Le système affiche prix, période et renouvellement.
4. L’utilisateur confirme la souscription.
5. Le statut du plan devient visible dans son espace.

## Cas limites

- Si le paiement échoue, l’utilisateur voit une action de reprise.
- Si l’utilisateur résilie, la date de fin d’accès reste visible.
- Si le plan change, le nouveau statut et la période applicable sont affichés.

## Critères d'acceptation

- L’utilisateur peut choisir un plan mensuel ou annuel.
- Le prix et la période sont visibles avant confirmation.
- Le statut d’abonnement est consultable.
- La résiliation est possible depuis l’espace.
