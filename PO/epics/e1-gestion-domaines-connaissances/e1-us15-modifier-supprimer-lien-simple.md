# E1-US15 — Modifier ou supprimer un lien simple

## Intention utilisateur

En tant qu'utilisateur, je veux modifier ou supprimer un lien simple afin de corriger les connexions entre mes notions.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F6 — Définir des liens entre notions |
| Priorité | P1 |
| Statut détaillé | Découpé depuis une feature à découper |
| Module externe | Aucun |

## Définition produit

Modifier un lien simple consiste à changer sa note libre.

Changer les notions reliées revient à supprimer le lien existant puis à créer un nouveau lien. Cette règle évite l'ambiguïté sur l'historique de la relation.

## Donnée éditable

| Donnée | Règle |
|---|---|
| Note libre | Peut être ajoutée, modifiée ou supprimée. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Modifier ou supprimer un lien simple”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Supprimer un lien simple retire la connexion visible entre les deux notions.
- Les deux notions restent présentes après suppression du lien.
- Les tags existants des notions restent conservés.
- La note libre du lien est enregistrée automatiquement quand elle est modifiée.
- L'utilisateur doit voir si la dernière modification de note est enregistrée.
- La note libre reste une information descriptive du lien simple.
- Si une notion est supprimée, les liens simples qui l'impliquent ne doivent plus apparaître.

## Parcours nominal de modification

1. L'utilisateur ouvre un lien simple depuis une notion ou une cartographie.
2. Il modifie la note libre.
3. La nouvelle note est visible quand le lien est consulté.
4. La modification valide est enregistrée automatiquement.

## Parcours nominal de suppression

1. L'utilisateur ouvre un lien simple.
2. Il demande à supprimer le lien.
3. Il confirme.
4. Le lien disparaît depuis les deux notions.
5. Les deux notions restent présentes dans leurs sections respectives.

## Cas limites

- Si l'utilisateur annule la suppression, le lien reste inchangé.
- Si la note libre est vidée, le lien reste valide sans note.
- Si l'une des notions n'existe plus dans la bibliothèque active, le lien ne doit plus être affiché.
- Si un lien supprimé était visible dans une cartographie, la cartographie doit refléter sa disparition.

## Critères d'acceptation

- L'utilisateur peut modifier la note libre d'un lien simple.
- L'utilisateur peut supprimer un lien simple.
- Les deux notions restent présentes après suppression du lien.
- Le lien supprimé disparaît depuis les deux notions.
- La modification de la note libre est enregistrée sans bouton de confirmation.
- Un lien sans note libre reste valide.
