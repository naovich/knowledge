# E1-US17 — Explorer une cartographie relationnelle simple

## Intention utilisateur

En tant qu'utilisateur, je veux explorer une cartographie relationnelle simple afin de visualiser les connexions entre plusieurs notions.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F7 — Afficher une cartographie relationnelle des connaissances |
| Priorité | P1 |
| Statut détaillé | Découpé depuis une feature à découper |
| Module externe | Aucun |

## Définition produit

La cartographie relationnelle simple est une vue visuelle composée de notions et de liens simples.

Elle montre les connexions existantes sans interpréter leur nature.

## Contenu de la cartographie

| Élément affiché | Règle |
|---|---|
| Nœud | Représente une notion. |
| Lien | Représente un lien simple actif entre deux notions. |
| Contexte | Permet de distinguer deux notions homonymes. |
| État de maîtrise | Peut être affiché si disponible via E10. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Explorer une cartographie relationnelle simple”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- La cartographie E1 affiche des notions, pas des domaines, cours, modules, chapitres ou sections comme nœuds principaux.
- La cartographie affiche uniquement les liens simples actifs.
- La cartographie ne montre pas de relation typée.
- La cartographie ne calcule pas de prérequis.
- La cartographie ne recommande pas de parcours.
- La cartographie peut être centrée sur une notion choisie.
- La cartographie peut être limitée à un domaine, un cours ou un contexte choisi pour rester lisible.
- Deux notions homonymes doivent rester distinguables par leur contexte.

## Parcours nominal

1. L'utilisateur ouvre la cartographie relationnelle depuis une notion, un cours ou un domaine.
2. Le produit affiche les notions pertinentes et leurs liens simples.
3. L'utilisateur peut sélectionner une notion.
4. Le produit met en évidence ses liens directs.
5. L'utilisateur peut ouvrir la fiche d'une notion depuis la cartographie.

## Cas limites

- Si aucun lien simple n'existe dans le contexte, la cartographie affiche un état vide explicite.
- Si le nombre de notions est élevé, le produit peut limiter l'affichage au contexte choisi ou à la notion centrée.
- Si deux notions ont le même nom, leur contexte doit être accessible.
- Si un lien simple est supprimé, il ne doit plus apparaître.
- Si une notion est supprimée, elle ne doit plus apparaître.

## Critères d'acceptation

- L'utilisateur peut ouvrir une cartographie relationnelle simple.
- La cartographie affiche des notions comme nœuds.
- La cartographie affiche des liens simples comme connexions.
- L'utilisateur peut sélectionner une notion dans la cartographie.
- L'utilisateur peut ouvrir une notion depuis la cartographie.
- Les liens affichés ne sont pas typés.
- Les prérequis, trous de connaissance et parcours recommandés ne sont pas affichés comme fonctionnalités E1.

