# E2-US03 — Afficher le contenu extrait d’une source importée

## Intention utilisateur

En tant qu’utilisateur, je veux voir le contenu extrait afin de l’utiliser sans manipuler la source originale.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F3 — Afficher le contenu extrait d’une source importée |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S1 |

## Définition produit

Le module S1 prépare la source importée. Knowledge récupère ce résultat, l’associe à la source d’origine et l’affiche sous une forme consultable : texte extrait, structure visible, blocs citables et références disponibles.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source importée | Oui | Source déjà ajoutée dans Knowledge. |
| Type de source | Oui | Format connu de la source importée. |
| Contenu préparé | Oui | Texte, structure visible, blocs citables et références retournés par S1. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | Sortie S1 affichée et conservée par Knowledge. |

## Règles métier

- L’action “Afficher le contenu extrait d’une source importée” s’applique à une source déjà importée.
- Knowledge affiche le résultat retourné par S1 sans porter la responsabilité de l’extraction documentaire.
- La source originale reste consultable depuis le contenu extrait.
- Les passages extraits conservent une référence source quand S1 la fournit.
- Module externe attendu : S1 fournit la préparation documentaire attendue : texte, structure visible, blocs citables et références disponibles.

## Parcours nominal

1. L’utilisateur ouvre une source déjà importée.
2. Il consulte l’onglet, la section ou la vue “Contenu extrait”.
3. Si le résultat S1 existe déjà, Knowledge l’affiche.
4. Si le résultat S1 n’existe pas encore, Knowledge demande l’analyse au module S1.
5. L’utilisateur consulte le texte extrait, la structure visible, les blocs citables et les références disponibles.

## Cas limites

- Si la source importée n’est plus disponible, Knowledge affiche que le contenu extrait ne peut pas être consulté.
- Si S1 retourne un résultat partiel, Knowledge affiche le contenu disponible.
- Si S1 ne retourne aucun contenu exploitable, Knowledge indique qu’aucun contenu extrait n’est disponible pour cette source.

## Critères d'acceptation

- L’utilisateur peut consulter le contenu extrait d’une source importée.
- La source originale reste consultable depuis le contenu extrait.
- Le résultat retourné par S1 est affiché quand il existe.
- Les références source sont conservées quand elles existent.
- Le résultat utilise la contribution du module externe (S1).
