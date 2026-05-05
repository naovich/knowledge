# E1-US20 — Afficher la maîtrise dans la structure

## Intention utilisateur

En tant qu'utilisateur, je veux voir mon niveau de maîtrise dans la structure afin de savoir où j'en suis dans mes connaissances.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F9 — Afficher le niveau de maîtrise par notion |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |
| Dépendance produit | E10 — Maîtrise et progression |

## Définition produit

E1 affiche la maîtrise dans les vues de structure. E1 ne calcule pas la maîtrise.

La maîtrise affichée provient de E10 et doit être interprétée par rapport au niveau cible actuel du cours ou de l'objectif d'apprentissage.

## Informations de maîtrise affichables

| Information | Source produit | Règle d'affichage |
|---|---|---|
| Score de maîtrise | E10 | Affiché si disponible. |
| Pourcentage de maîtrise | E10 | Affiché si disponible et pertinent. |
| Niveau de maîtrise | E10 | Affiché sous forme qualitative. |
| État de maîtrise | E10 | Non commencé, découverte, fragile, en progression, maîtrisé ou avancé. |
| Niveau cible | E10 ou information du cours | Affiché quand nécessaire pour lever l'ambiguïté. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Afficher la maîtrise dans la structure”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- E1 affiche un seul score de maîtrise par contenu quand E10 le fournit.
- Ce score est relatif au niveau cible actuel.
- E1 ne doit pas afficher plusieurs scores concurrents pour débutant, intermédiaire, avancé et expert sur le même contenu.
- Si le niveau cible change, E1 affiche les valeurs recalculées ou fournies par E10.
- Si aucune donnée de maîtrise n'existe, E1 affiche un état non commencé ou une absence de donnée selon la règle E10.
- L'affichage de maîtrise peut apparaître sur les notions.
- L'affichage de maîtrise peut apparaître sur les niveaux parents si E10 fournit une agrégation.
- E1 ne définit pas les seuils de maîtrise.

## Emplacements d'affichage attendus

| Vue E1 | Donnée de maîtrise attendue |
|---|---|
| Arbre global | État ou pourcentage si disponible. |
| Arbre contextuel | État ou pourcentage si disponible. |
| Détail d'une notion | Données de maîtrise de la notion si disponibles. |
| Relations directes | État de maîtrise des notions liées si disponible. |
| Cartographie simple | Indicateur de maîtrise si disponible et lisible. |

## Parcours nominal

1. L'utilisateur consulte une vue E1.
2. Le produit récupère ou reçoit les informations de maîtrise disponibles via E10.
3. Le produit affiche la maîtrise au bon niveau de structure.
4. L'utilisateur peut comprendre si un contenu est non commencé, fragile, en progression ou maîtrisé.
5. Le niveau cible utilisé est visible quand l'interprétation pourrait être ambiguë.

## Cas limites

- Si E10 ne fournit pas encore de score, la vue E1 reste utilisable.
- Si un parent contient des enfants avec des maîtrises différentes, E1 affiche uniquement l'agrégation fournie par E10.
- Si l'utilisateur consulte une notion supprimée, aucune maîtrise n'est affichée dans E1.
- Si deux vues affichent le même contenu, elles doivent présenter une maîtrise cohérente.

## Critères d'acceptation

- E1 affiche la maîtrise d'une notion quand E10 la fournit.
- E1 peut afficher la maîtrise agrégée d'un parent quand E10 la fournit.
- Le niveau cible est identifiable quand nécessaire.
- E1 ne calcule pas les scores.
- E1 ne définit pas les seuils de maîtrise.
- Une absence de donnée de maîtrise ne bloque pas la navigation.

