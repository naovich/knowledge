# E13-US03 — Configurer les préférences d’apprentissage

## Intention utilisateur

En tant qu’utilisateur, je veux adapter ma manière d’apprendre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E13-F3 — Paramètres de préférences d’apprentissage |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Les préférences couvrent formats, rythme, langue, niveau de détail et feedback.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Utilisateur | Oui | Utilisateur configurant ou consultant son espace. |
| Paramètre ou vue | Oui | Onboarding, workspace, préférence, objectif, tableau de bord ou historique. |
| Valeur actuelle | Oui | Choix, état ou information affichée. |
| Action utilisateur | Non | Modifier, reprendre, consulter, inviter ou gérer selon la vue. |

## Règles métier

- L’action “Configurer les préférences d’apprentissage” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- La valeur actuelle d’un paramètre est visible.
- Les choix valides sont enregistrés automatiquement.
- Les recommandations utilisent les objectifs et préférences quand ils existent.
- Un état vide du tableau de bord ou de l’historique propose une action utile.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre son espace ou ses paramètres.
2. Il choisit “Configurer les préférences d’apprentissage”.
3. Le système affiche la valeur actuelle et les choix disponibles.
4. L’utilisateur modifie ou consulte l’information.
5. La vue reflète le nouvel état ou propose une action utile.

## Cas limites

- Si aucune activité n’existe, la vue propose une première action.
- Si une préférence est absente, une valeur par défaut claire est utilisée.
- Si un objectif change, les prochaines recommandations utilisent le nouvel objectif.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Configurer les préférences d’apprentissage”.
- La valeur actuelle est visible.
- Les choix disponibles sont clairs.
- Les changements valides sont enregistrés automatiquement.
