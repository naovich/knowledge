# E2-US01 — Importer un texte brut

## Intention utilisateur

En tant qu’utilisateur, je veux coller un texte afin de le transformer en source exploitable.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F1 — Importer du texte brut |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S1 |

## Définition produit

Le texte brut est une source textuelle saisie ou collée par l’utilisateur. Knowledge conserve ce texte comme source originale. Le module S1 peut préparer ce texte pour le rendre exploitable : normalisation, découpage en blocs citables, métadonnées et structure documentaire éventuelle.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Texte brut | Oui | Texte saisi ou collé par l’utilisateur. |
| Type de source | Oui | Texte. |
| Résultat de préparation documentaire | Oui | Résultat retourné par S1 pour ce texte : texte normalisé, blocs citables, structure éventuelle et références disponibles. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | Sortie S1 affichée à l’utilisateur après import quand une préparation documentaire est demandée. |

## Règles métier

- L’action “Importer un texte brut” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le texte saisi ou collé reste consultable comme source originale.
- Les passages utilisés dans un résultat conservent une référence source quand elle existe.
- Le texte importé reste disponible comme source, même si l’utilisateur n’exploite pas immédiatement le résultat de préparation documentaire.
- Module externe attendu : S1 prépare le texte comme document exploitable : texte normalisé, blocs citables, métadonnées et structure documentaire éventuelle.

## Parcours nominal

1. L’utilisateur saisit ou colle un texte.
2. Il lance l’action “Importer un texte brut”.
3. Le système conserve le texte comme source originale.
4. Le système transmet le texte au module S1 pour préparation documentaire.
5. Le système affiche le texte original et, quand il existe, le résultat de préparation retourné par S1.

## Cas limites

- Si le texte est vide, le système indique qu’aucune source ne peut être importée.
- Si S1 retourne une préparation partielle, le système affiche le résultat disponible.
- Si S1 ne retourne aucun résultat de préparation, le texte original reste consultable comme source importée.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Importer un texte brut”.
- Le texte original reste consultable.
- Le résultat retourné par S1 est affiché quand il existe.
- Les références source sont conservées quand elles existent.
- Le résultat affiché correspond à la préparation documentaire retournée par S1.
