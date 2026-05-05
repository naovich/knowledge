# E1-US16 — Voir les relations directes d'une notion

## Intention utilisateur

En tant qu'utilisateur, je veux voir les notions directement liées à une notion afin de comprendre ses connexions immédiates.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F7 — Afficher une cartographie relationnelle des connaissances |
| Priorité | P1 |
| Statut détaillé | Découpé depuis une feature à découper |
| Module externe | Aucun |

## Définition produit

Une relation directe est un lien simple existant entre la notion consultée et une autre notion.

Cette US couvre la consultation des relations immédiates d'une notion, pas l'exploration d'une carte complète.

## Informations affichées

| Information | Règle |
|---|---|
| Notion consultée | Toujours visible. |
| Notions liées directement | Liste des notions reliées par lien simple. |
| Contexte de chaque notion liée | Domaine, cours, module, chapitre ou section selon le niveau nécessaire pour lever l'ambiguïté. |
| Note libre du lien | Visible si elle existe. |
| Sources associées aux notions | Consultables si elles existent. |
| État de maîtrise | Visible si disponible via E10. |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Voir les relations directes d'une notion”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Seules les notions reliées par un lien simple actif sont affichées.
- Les relations indirectes ne sont pas affichées dans cette US.
- Une notion supprimée de la bibliothèque active ne doit pas apparaître comme notion liée.
- Deux notions ayant le même nom doivent être distinguées par leur contexte.
- La vue ne doit pas qualifier la nature du lien.
- La vue peut afficher la maîtrise fournie par E10, mais ne la calcule pas.

## Parcours nominal

1. L'utilisateur ouvre une notion.
2. Il consulte la zone des relations directes.
3. Il voit les notions reliées par lien simple.
4. Il peut ouvrir une notion liée.
5. Il peut consulter la note libre du lien si elle existe.

## Cas limites

- Si la notion n'a aucun lien simple, l'utilisateur voit clairement qu'aucune relation directe n'existe.
- Si plusieurs notions liées portent le même nom, leur contexte permet de les distinguer.
- Si une source associée manque, la relation reste affichable.
- Si le score de maîtrise n'est pas disponible, la relation reste affichable sans score.

## Critères d'acceptation

- L'utilisateur peut voir les notions directement liées à une notion.
- Les notions liées affichent un contexte suffisant.
- L'utilisateur peut ouvrir une notion liée.
- Une notion sans relation directe affiche un état vide compréhensible.
- La vue n'invente pas de type de relation.
- La vue ne calcule pas la maîtrise.

