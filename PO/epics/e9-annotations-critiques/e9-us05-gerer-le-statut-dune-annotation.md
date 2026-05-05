# E9-US05 — Gérer le statut d’une annotation

## Intention utilisateur

En tant qu’utilisateur, je veux suivre le traitement des annotations.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E9-F5 — Gérer le statut d’une annotation |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Le statut indique proposée, validée, ignorée, archivée ou transformée.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Passage concerné | Oui | Extrait, notion, source, résultat IA ou partie de cours visée. |
| Type d’annotation | Oui | Pratique ancienne, obsolescence, contradiction, nuance ou alternative moderne. |
| Justification | Oui | Explication du signalement et source critique quand elle existe. |
| Statut | Oui | Proposée, validée, ignorée, archivée ou transformée. |

## Règles métier

- L’action “Gérer le statut d’une annotation” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- L’annotation cible un passage ou contenu identifiable.
- Le type d’annotation est visible.
- La justification explique la nuance, l’obsolescence ou la contradiction.
- L’utilisateur peut changer le statut de l’annotation.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. Le système détecte ou reçoit un signal critique.
2. L’utilisateur consulte “Gérer le statut d’une annotation”.
3. Le passage concerné, la justification et les sources sont affichés.
4. L’utilisateur choisit un statut ou une action de transformation.
5. Le cours affiche l’état critique retenu.

## Cas limites

- Si la confiance est faible, l’annotation le signale.
- Si aucune alternative moderne n’est connue, l’annotation reste une alerte de vérification.
- Si le passage source devient indisponible, l’annotation garde son historique.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Gérer le statut d’une annotation”.
- Le passage concerné est identifiable.
- Le type et la justification sont visibles.
- Le statut peut être géré.
