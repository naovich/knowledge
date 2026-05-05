# E9-US01 — Détecter une pratique ancienne

## Intention utilisateur

En tant qu’utilisateur, je veux repérer les pratiques anciennes.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E9-F1 — Détecter une pratique ancienne |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S4 |

## Définition produit

La détection signale une approche encore compréhensible mais moins recommandée.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Passage concerné | Oui | Extrait, notion, source, résultat IA ou partie de cours visée. |
| Type d’annotation | Oui | Pratique ancienne, obsolescence, contradiction, nuance ou alternative moderne. |
| Justification | Oui | Explication du signalement et source critique quand elle existe. |
| Statut | Oui | Proposée, validée, ignorée, archivée ou transformée. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Détecter une pratique ancienne” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- L’annotation cible un passage ou contenu identifiable.
- Le type d’annotation est visible.
- La justification explique la nuance, l’obsolescence ou la contradiction.
- L’utilisateur peut changer le statut de l’annotation.
- Module externe attendu : S4 fournit la recherche externe, la qualification, la critique ou la proposition d’enrichissement attendue.

## Parcours nominal

1. Le système détecte ou reçoit un signal critique.
2. L’utilisateur consulte “Détecter une pratique ancienne”.
3. Le passage concerné, la justification et les sources sont affichés.
4. L’utilisateur choisit un statut ou une action de transformation.
5. Le cours affiche l’état critique retenu.

## Cas limites

- Si la confiance est faible, l’annotation le signale.
- Si aucune alternative moderne n’est connue, l’annotation reste une alerte de vérification.
- Si le passage source devient indisponible, l’annotation garde son historique.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Détecter une pratique ancienne”.
- Le passage concerné est identifiable.
- Le type et la justification sont visibles.
- Le statut peut être géré.
- Le résultat utilise la contribution du module externe (S4).
