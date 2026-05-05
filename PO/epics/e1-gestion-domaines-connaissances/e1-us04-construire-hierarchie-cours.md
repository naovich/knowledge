# E1-US04 — Construire la hiérarchie d'un cours

## Intention utilisateur

En tant qu'utilisateur, je veux ajouter des modules, chapitres et sections à un cours afin d'organiser progressivement le sujet.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F3 — Créer des modules, chapitres, sections et notions |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

La hiérarchie d'un cours suit l'ordre suivant :

1. cours
2. module
3. chapitre
4. section
5. notion

Cette US couvre la création des modules, chapitres et sections. La création détaillée d'une notion est couverte par E1-US05.

## Données produit attendues

| Élément créé | Parent obligatoire | Données obligatoires | Données optionnelles |
|---|---|---|---|
| Module | Cours | Nom | Description, objectif |
| Chapitre | Module | Nom | Description, objectif |
| Section | Chapitre | Nom | Description |

## Règles métier

- Un module ne peut être créé que dans un cours.
- Un chapitre ne peut être créé que dans un module.
- Une section ne peut être créée que dans un chapitre.
- Un cours peut contenir plusieurs modules.
- Un module peut contenir plusieurs chapitres.
- Un chapitre peut contenir plusieurs sections.
- Un module, chapitre ou section peut être créé vide.
- Les éléments d'un même niveau peuvent être ordonnés.
- L'ordre défini par l'utilisateur est l'ordre de référence dans l'arbre de progression.
- La création d'un élément de structure ne crée pas automatiquement ses enfants.
- La structure peut être partielle : un cours peut avoir un module sans chapitre, ou un chapitre sans section.

## Parcours nominal

1. L'utilisateur ouvre un cours.
2. Il ajoute un module avec un nom.
3. Il peut ajouter un ou plusieurs chapitres dans ce module.
4. Il peut ajouter une ou plusieurs sections dans chaque chapitre.
5. Les éléments créés apparaissent dans l'ordre choisi.
6. L'utilisateur peut continuer à compléter la structure plus tard.

## Cas limites

- Si le nom d'un module, chapitre ou section est vide, l'élément n'est pas créé.
- Si l'utilisateur tente de créer un chapitre sans module parent, l'action n'est pas disponible.
- Si l'utilisateur tente de créer une section sans chapitre parent, l'action n'est pas disponible.
- Si deux éléments frères ont le même nom, ils peuvent coexister mais doivent rester distinguables par leur position ou leur contexte.

## Critères d'acceptation

- L'utilisateur peut créer un module dans un cours.
- L'utilisateur peut créer un chapitre dans un module.
- L'utilisateur peut créer une section dans un chapitre.
- Chaque élément créé apparaît sous son parent.
- La hiérarchie respecte toujours l'ordre cours, module, chapitre, section, notion.
- L'utilisateur peut créer une structure incomplète et la compléter plus tard.
- L'ordre des éléments frères est visible dans la navigation.

