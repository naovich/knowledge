# E2-US07 — Rattacher une source à un élément de connaissance existant

## Intention utilisateur

En tant qu’utilisateur, je veux rattacher une source à un cours, module, chapitre, section ou notion afin de l’utiliser comme support ou justification au bon endroit.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F7 — Rattacher une source à un élément de connaissance existant |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Le rattachement relie une source importée à un élément de connaissance existant : cours, module, chapitre, section ou notion. Le rattachement indique pourquoi la source est liée à cet élément.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source importée | Oui | Source déjà ajoutée dans Knowledge. |
| Élément cible | Oui | Cours, module, chapitre, section ou notion existante auquel la source est rattachée. |
| Rôle du rattachement | Oui | Support principal, source complémentaire, justification, exemple, approfondissement ou référence. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |

## Règles métier

- L’action “Rattacher une source à un élément de connaissance existant” s’applique à une source déjà importée.
- La cible de rattachement est choisie parmi les éléments existants : cours, module, chapitre, section ou notion.
- Une source peut être rattachée à plusieurs éléments si l’utilisateur crée plusieurs rattachements.
- Chaque rattachement possède un rôle explicite.
- La source originale reste consultable depuis l’élément rattaché.
- Les passages utilisés dans un rattachement conservent une référence source quand elle existe.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre une source importée.
2. Il lance l’action “Rattacher à un élément de connaissance”.
3. Le système affiche les domaines et cours disponibles.
4. L’utilisateur choisit la cible : cours, module, chapitre, section ou notion.
5. L’utilisateur choisit le rôle du rattachement.
6. Le système crée le rattachement et le rend visible depuis la source et depuis l’élément cible.

## Cas limites

- Si aucun élément cible n’existe, le système indique qu’aucun rattachement ne peut être créé.
- Si l’utilisateur choisit une cible qui n’existe plus, le système demande de choisir une autre cible.
- Si la source est déjà rattachée à la même cible avec le même rôle, le système signale le rattachement existant.

## Critères d'acceptation

- L’utilisateur peut rattacher une source à un cours, module, chapitre, section ou notion.
- L’utilisateur peut choisir le rôle du rattachement.
- Le rattachement est visible depuis la source.
- Le rattachement est visible depuis l’élément cible.
- Les références source sont conservées quand elles existent.
