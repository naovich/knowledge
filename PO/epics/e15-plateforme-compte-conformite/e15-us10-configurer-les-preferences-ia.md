# E15-US10 — Configurer les préférences IA

## Intention utilisateur

En tant qu’utilisateur, je veux adapter l’IA à mes préférences.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F10 — Préférences IA (modèle, ton, langue) |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Les préférences couvrent langue, ton, niveau de détail et mode de réponse.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Langue | Non | Langue préférée pour réponses et contenus IA. |
| Ton | Non | Style de réponse souhaité. |
| Niveau de détail | Non | Synthétique, standard ou détaillé. |
| Préférence active | Oui | Valeur utilisée par défaut dans les interactions IA. |

## Règles métier

- Les préférences IA sont modifiables depuis l’espace utilisateur.
- Les réponses IA utilisent ces préférences quand le contexte le permet.
- L’utilisateur peut revenir à une valeur par défaut.
- Les modifications valides sont enregistrées automatiquement.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre les préférences IA.
2. Le système affiche les valeurs actuelles.
3. L’utilisateur modifie langue, ton ou niveau de détail.
4. Le changement est enregistré automatiquement.
5. Les prochaines réponses IA utilisent la préférence active.

## Cas limites

- Si une préférence n’est pas applicable à une réponse, le comportement standard est utilisé.
- Si l’utilisateur vide une préférence optionnelle, la valeur par défaut s’applique.
- Si plusieurs langues sont présentes dans une source, la préférence de réponse reste distincte de la langue source.

## Critères d'acceptation

- L’utilisateur peut modifier ses préférences IA.
- Les valeurs actives sont visibles.
- Les modifications valides sont enregistrées automatiquement.
- Les réponses IA tiennent compte des préférences applicables.
