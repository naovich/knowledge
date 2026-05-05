# E2-US06 — Générer un résumé depuis une source

## Intention utilisateur

En tant qu’utilisateur, je veux obtenir un résumé afin de comprendre rapidement une source.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F6 — Générer un résumé depuis une source |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S2 |

## Définition produit

Le résumé est une synthèse agnostique produite par S2 à partir d’une source préparée par S1. Knowledge affiche ce résumé et conserve les références source disponibles.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source préparée | Oui | Source déjà préparée par S1. |
| Contenu disponible | Oui | Texte, blocs ou structure visible exploitables. |
| Résumé | Oui | Synthèse retournée par S2. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | Sortie S2 affichée par Knowledge. |

## Règles métier

- Le résumé est produit à partir d’une source préparée.
- Le résumé reste relié à la source originale.
- Les passages utilisés dans un résumé conservent une référence source quand elle existe.
- Module externe attendu : S2 fournit le résumé agnostique et les références disponibles.

## Parcours nominal

1. Une source dispose d’un contenu préparé par S1.
2. S2 produit un résumé à partir du contenu préparé.
3. Knowledge affiche le résumé retourné par S2.
4. L’utilisateur consulte le résumé et les références disponibles.

## Cas limites

- Quand S2 retourne un résumé vide, Knowledge affiche l’état correspondant.
- Quand S2 retourne un résumé partiel, Knowledge affiche le résumé disponible.

## Critères d'acceptation

- Le résumé retourné par S2 est consultable.
- La source originale reste consultable.
- Les références source sont conservées quand elles existent.
- Le résultat utilise la contribution du module externe S2.
