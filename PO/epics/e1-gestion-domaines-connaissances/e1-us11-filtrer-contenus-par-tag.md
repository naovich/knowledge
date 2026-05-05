# E1-US11 — Filtrer les contenus par tag

## Intention utilisateur

En tant qu'utilisateur, je veux filtrer les contenus par tag afin de retrouver rapidement tous les éléments associés à un même classement.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F5 — Ajouter des tags aux contenus |
| Priorité | P1 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Filtrer par tag signifie afficher uniquement les contenus associés à un tag précis.

Le filtre doit utiliser le tag exact choisi, pas seulement son libellé. Cette règle évite de mélanger deux tags homonymes.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Filtrer les contenus par tag”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Le filtre par tag s'applique à un tag identifié précisément.
- Deux tags ayant le même libellé ne doivent pas produire automatiquement le même résultat.
- Le résultat peut contenir plusieurs types de contenus : domaine, cours, module, chapitre, section, notion, fiche ou note.
- Le résultat doit indiquer le contexte du contenu quand c'est nécessaire pour le comprendre.
- Un contenu supprimé de la bibliothèque active n'apparaît pas dans le filtre.
- Un tag sans contenu associé produit une vue vide explicite.

## Informations affichées dans un résultat

| Information | Règle |
|---|---|
| Nom du contenu | Toujours affiché. |
| Type de contenu | Toujours affiché pour distinguer domaine, cours, notion, etc. |
| Contexte hiérarchique | Affiché quand le contenu n'est pas un domaine. |
| Tag utilisé | Affiché pour rappeler le filtre actif. |
| État de maîtrise | Affiché si disponible via E10 et pertinent pour le type de contenu. |

## Parcours nominal

1. L'utilisateur sélectionne un tag.
2. Le produit affiche les contenus associés à ce tag exact.
3. L'utilisateur peut ouvrir un contenu depuis le résultat.
4. L'utilisateur peut retirer le filtre pour revenir à la vue précédente.

## Cas limites

- Si aucun contenu n'est associé au tag, l'utilisateur voit que le tag existe mais n'a pas encore de contenu associé.
- Si deux tags ont le même libellé, l'utilisateur voit clairement lequel est utilisé comme filtre.
- Si un contenu a plusieurs tags, il apparaît dans le résultat de chacun de ses tags.
- Si le tag est supprimé pendant que le filtre est actif, le filtre n'a plus de résultat valide.

## Critères d'acceptation

- L'utilisateur peut afficher les contenus associés à un tag précis.
- Le filtre respecte l'identité du tag, pas seulement son libellé.
- Les résultats affichent le type et le contexte des contenus.
- Un tag homonyme ne mélange pas ses résultats avec un autre tag.
- L'utilisateur peut ouvrir un contenu depuis le filtre.
