# E1-US14 — Créer un lien simple entre notions

## Intention utilisateur

En tant qu'utilisateur, je veux créer un lien simple entre deux notions afin d'indiquer qu'elles sont connectées dans mon apprentissage.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F6 — Définir des liens entre notions |
| Priorité | P1 |
| Statut détaillé | Découpé depuis une feature à découper |
| Module externe | Aucun |

## Définition produit

Un lien simple est une relation non typée entre deux notions existantes.

Il signifie uniquement : "ces deux notions sont liées".

Les interprétations suivantes relèvent de relations avancées et typées :

- la notion A est un prérequis de la notion B ;
- la notion A explique la notion B ;
- la notion A contredit la notion B ;
- la notion A est plus importante que la notion B ;
- l'utilisateur doit apprendre A avant B.

Ces interprétations avancées appartiennent à E12.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Première notion | Oui | Doit être une notion existante. |
| Deuxième notion | Oui | Doit être une autre notion existante. |
| Note libre | Non | Sert à rappeler pourquoi l'utilisateur a créé le lien. Elle ne type pas la relation. |

## Règles métier

- Un lien simple relie exactement deux notions.
- Un lien simple est non orienté : si A est lié à B, B est lié à A.
- Une notion ne peut pas être liée à elle-même.
- Deux notions ne doivent pas avoir plusieurs fois le même lien simple actif.
- Les notions liées peuvent appartenir au même cours ou à des cours différents.
- Les notions liées peuvent appartenir au même domaine ou à des domaines différents.
- Un lien simple décrit seulement une connexion non typée entre deux notions.
- Créer un lien simple rend la relation visible dans la vue des relations directes et dans la cartographie simple.

## Parcours nominal

1. L'utilisateur ouvre une notion.
2. Il demande à ajouter un lien vers une autre notion.
3. Il recherche ou sélectionne la deuxième notion.
4. Il peut ajouter une note libre.
5. Il confirme.
6. Les deux notions sont reliées par un lien simple.
7. Le lien devient visible depuis chacune des deux notions.

## Cas limites

- Si l'utilisateur choisit la même notion comme départ et arrivée, le lien est refusé.
- Si le lien existe déjà entre les deux notions, aucun doublon n'est créé.
- Si la deuxième notion a le même nom qu'une autre notion, son contexte hiérarchique doit permettre de choisir la bonne.
- Si l'utilisateur annule avant confirmation, aucun lien n'est créé.

## Critères d'acceptation

- L'utilisateur peut relier deux notions existantes.
- Le lien est visible depuis les deux notions.
- Le lien est enregistré comme relation non typée.
- L'ordre d'apprentissage reste défini par les parcours ou relations avancées dédiées.
- Le produit empêche le lien d'une notion vers elle-même.
- Le produit empêche les doublons de lien simple entre les mêmes notions.
- Les notions de domaines différents peuvent être reliées.
