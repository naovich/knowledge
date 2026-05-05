# E1-US13 — Fusionner des tags

## Intention utilisateur

En tant qu'utilisateur, je veux fusionner deux tags ou plus afin de corriger des doublons quand plusieurs tags désignent réellement le même sens.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F5 — Ajouter des tags aux contenus |
| Priorité | P1 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | S3 optionnel pour proposer des fusions candidates avec le contexte des tags existants |

## Définition produit

Fusionner des tags consiste à remplacer plusieurs tags distincts par un tag final unique.

Après fusion :

- les contenus associés aux tags fusionnés sont rattachés au tag final ;
- les anciens tags ne sont plus proposés comme tags actifs ;
- l'historique de fusion reste consultable.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Fusionner des tags”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- La fusion doit être une action explicite.
- L'utilisateur doit choisir le tag final.
- Le produit doit afficher un aperçu des contenus affectés avant confirmation.
- La fusion ne doit jamais être décidée uniquement par le libellé.
- Deux tags avec le même libellé peuvent rester séparés si leur sens diffère.
- Deux tags avec des libellés différents peuvent être fusionnés s'ils désignent le même sens.
- La fusion ne supprime aucun contenu.
- La fusion ne déplace aucun contenu dans la hiérarchie.
- La fusion conserve l'association des contenus au tag final.
- Une fusion doit conserver un historique indiquant quels tags ont été fusionnés et vers quel tag final.
- Si S2 propose une fusion candidate, l'utilisateur reste responsable de la confirmation en mode manuel.

## Parcours nominal

1. L'utilisateur sélectionne plusieurs tags.
2. Il demande à les fusionner.
3. Il choisit le tag final ou définit un nouveau libellé final.
4. Le produit affiche les contenus qui seront rattachés au tag final.
5. L'utilisateur confirme.
6. Les contenus associés aux anciens tags sont rattachés au tag final.
7. Les anciens tags ne sont plus proposés comme tags actifs.
8. L'historique de fusion devient consultable.

## Cas limites

- Si l'utilisateur annule avant confirmation, aucun tag n'est fusionné.
- Si les tags sélectionnés n'ont pas le même sens, l'utilisateur peut abandonner la fusion.
- Si deux tags ont le même libellé mais des contextes différents, le produit doit encourager la vérification avant fusion.
- Si un contenu était associé à plusieurs tags fusionnés, il ne reçoit le tag final qu'une seule fois.
- Si un ancien tag était utilisé dans un filtre actif, le filtre doit pointer vers le tag final ou indiquer clairement que le tag a été fusionné.

## Critères d'acceptation

- L'utilisateur peut sélectionner au moins deux tags à fusionner.
- L'utilisateur peut choisir le tag final.
- L'utilisateur voit l'impact de la fusion avant confirmation.
- La fusion rattache les contenus des anciens tags au tag final.
- Aucun contenu n'est supprimé par la fusion.
- Les anciens tags ne sont plus proposés comme tags actifs.
- L'historique de fusion est consultable.
- Deux tags homonymes ne sont jamais fusionnés uniquement sur la base de leur libellé.
