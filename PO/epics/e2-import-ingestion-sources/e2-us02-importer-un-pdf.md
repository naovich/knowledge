# E2-US02 — Importer un PDF

## Intention utilisateur

En tant qu’utilisateur, je veux importer un PDF afin d’en extraire le contenu utile.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F2 — Importer un PDF |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S1 |

## Définition produit

Le PDF est ajouté comme source documentaire. Knowledge conserve le fichier d’origine et affiche le résultat de préparation fourni par S1 : texte extrait, structure visible, blocs citables et références disponibles.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Fichier PDF | Oui | Fichier fourni par l’utilisateur. |
| Type de source | Oui | PDF. |
| Résultat de préparation | Oui | Résultat retourné par S1 pour ce PDF : texte extrait, structure visible, blocs citables et références disponibles. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | Sortie S1 affichée à l’utilisateur après import. |

## Règles métier

- L’action “Importer un PDF” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le résultat d’import garde la source originale consultable.
- Les passages utilisés dans un résultat conservent une référence source quand elle existe.
- Le PDF importé reste disponible comme source, même si l’utilisateur n’exploite pas immédiatement le contenu extrait.
- Module externe attendu : S1 fournit la préparation documentaire attendue : texte extrait, structure visible, blocs citables et références disponibles.

## Parcours nominal

1. L’utilisateur choisit un fichier PDF.
2. Il lance l’action “Importer un PDF”.
3. Le système transmet le PDF au module S1.
4. Le système affiche le résultat retourné par S1.
5. L’utilisateur consulte le PDF importé, le contenu extrait et les références disponibles.

## Cas limites

- Si la source est vide ou illisible, le système affiche une erreur exploitable.
- Si S1 retourne un résultat partiel, le système affiche le résultat disponible.
- Si S1 ne retourne aucun contenu exploitable, le PDF reste consultable comme source importée.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Importer un PDF”.
- Le PDF importé reste consultable.
- Le résultat retourné par S1 est affiché quand il existe.
- Les références source sont conservées quand elles existent.
- Le résultat utilise la contribution du module externe (S1).
