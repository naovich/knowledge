# E15-US12 — Gérer la facturation au dépassement de repli

## Intention utilisateur

En tant que produit, je veux une option de repli économique.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F12 — Facturation au dépassement (option de repli) |
| Priorité | P3 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

La facturation au dépassement exige consentement explicite avant activation.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Condition d’activation | Oui | Situation où l’abonnement simple ne suffit plus à équilibrer les coûts. |
| Information tarifaire | Oui | Règle de dépassement expliquée avant activation. |
| Consentement explicite | Oui | Accord utilisateur avant toute facturation supplémentaire. |
| Statut de dépassement | Oui | Inactif, proposé, accepté ou désactivé. |

## Règles métier

- La facturation au dépassement est une option de repli.
- Elle nécessite une information tarifaire claire.
- Le consentement explicite est obligatoire avant activation.
- Le modèle d’abonnement simple reste prioritaire.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. Le produit identifie un besoin de repli économique.
2. Le système affiche la règle tarifaire proposée.
3. L’utilisateur accepte ou refuse explicitement.
4. Le statut de dépassement est enregistré.
5. L’utilisateur peut consulter ou désactiver ce statut selon les règles retenues.

## Cas limites

- Si l’utilisateur refuse, aucune facturation au dépassement n’est appliquée.
- Si la règle tarifaire change, un nouveau consentement est demandé.
- Si le dépassement est désactivé, le produit applique les règles du plan standard.

## Critères d'acceptation

- La facturation au dépassement reste une option de repli.
- L’utilisateur voit la règle tarifaire avant activation.
- Le consentement explicite est obligatoire.
- Le statut de dépassement est consultable.
