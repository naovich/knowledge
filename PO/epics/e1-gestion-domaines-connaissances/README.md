# E1 — Gestion des domaines et connaissances

## Objectif détaillé

Permettre à l'utilisateur de créer, organiser, modifier, relier et consulter ses connaissances dans une structure pédagogique claire.

Cette épique définit le modèle de connaissance principal de l'application :

1. domaine
2. cours
3. module
4. chapitre
5. section
6. notion

La notion est le niveau pédagogique le plus fin de cette hiérarchie.

## Positionnement

E1 décrit la structure manuelle et consultable des connaissances. Elle ne génère pas automatiquement un cours, ne calcule pas la maîtrise et ne transforme pas une source brute en contenu pédagogique.

Les autres épiques peuvent utiliser les objets définis par E1 :

- E3 peut créer automatiquement des domaines, cours, modules, chapitres, sections, notions, tags et liens simples en utilisant le modèle E1.
- E10 fournit les scores, états et niveaux de maîtrise affichés par E1.
- E7 fournit les informations de révision affichables dans E1.
- E12 exploite les liens entre notions à un niveau avancé avec relations typées, prérequis, trous de connaissance et parcours recommandés.
- E14 peut habiller visuellement l'arbre E1 sous forme de carte gamifiée.

## Vocabulaire de référence

| Terme | Définition détaillée |
|---|---|
| Bibliothèque | Ensemble des domaines de l'utilisateur. C'est la vue racine des connaissances. |
| Domaine | Grand espace regroupant des cours autour d'un sujet majeur, par exemple informatique, mathématiques, histoire ou langue arabe. |
| Cours | Contenu structuré rattaché à un seul domaine et dédié à un sujet précis. |
| Module | Grande partie d'un cours. Un module regroupe des chapitres. |
| Chapitre | Partie pédagogique d'un module. Un chapitre regroupe des sections. |
| Section | Sous-partie d'un chapitre. Une section regroupe des notions. |
| Notion | Unité pédagogique minimale pouvant être apprise, expliquée, évaluée, révisée et maîtrisée. |
| Élément de connaissance | Terme générique désignant domaine, cours, module, chapitre, section ou notion. |
| Tag | Étiquette contextualisée ajoutée à un contenu pour le classer, le filtrer ou le retrouver en dehors de la hiérarchie principale. |
| Lien simple | Relation non typée entre deux notions existantes. Le lien indique une connexion, sans dire si elle est un prérequis, une conséquence, une contradiction ou un approfondissement. |
| Arbre de progression | Vue hiérarchique de la bibliothèque ou d'une partie de la bibliothèque. |
| Cartographie relationnelle | Vue simple montrant les notions reliées par des liens simples. |

## Règles structurelles globales

- Un domaine peut contenir zéro, un ou plusieurs cours.
- Un cours appartient à un seul domaine.
- Un cours peut contenir zéro, un ou plusieurs modules.
- Un module appartient à un seul cours.
- Un module peut contenir zéro, un ou plusieurs chapitres.
- Un chapitre appartient à un seul module.
- Un chapitre peut contenir zéro, une ou plusieurs sections.
- Une section appartient à un seul chapitre.
- Une section peut contenir zéro, une ou plusieurs notions.
- Une notion appartient à une seule section dans la hiérarchie principale.
- Le parcours n'est pas un niveau hiérarchique E1. C'est un chemin de navigation ou de recommandation traité par les épiques concernées.
- Les tags ne modifient jamais la hiérarchie pédagogique principale.
- Les liens simples ne remplacent pas la hiérarchie pédagogique principale.

## Découpage détaillé

| ID | User story détaillée | Source backlog | Priorité | Module externe |
|---|---|---|---:|---|
| E1-US01 | [Créer un domaine](./e1-us01-creer-domaine.md) | E1-F1 | P0 | Aucun |
| E1-US02 | [Modifier un domaine](./e1-us02-modifier-domaine.md) | E1-F4 | P0 | Aucun |
| E1-US03 | [Créer un cours dans un domaine](./e1-us03-creer-cours-dans-domaine.md) | E1-F2 | P0 | Aucun |
| E1-US04 | [Construire la hiérarchie d'un cours](./e1-us04-construire-hierarchie-cours.md) | E1-F3 | P0 | Aucun |
| E1-US05 | [Créer et renseigner une notion](./e1-us05-creer-renseigner-notion.md) | E1-F3 | P0 | Aucun |
| E1-US06 | [Modifier un élément de connaissance](./e1-us06-modifier-element-connaissance.md) | E1-F4 | P0 | Aucun |
| E1-US07 | [Déplacer un élément de connaissance](./e1-us07-deplacer-element-connaissance.md) | E1-F4 | P0 | Aucun |
| E1-US08 | [Supprimer un élément de connaissance](./e1-us08-supprimer-element-connaissance.md) | E1-F4 | P0 | Aucun |
| E1-US09 | [Créer et gérer des tags](./e1-us09-creer-gerer-tags.md) | E1-F5 | P1 | S2 + S3 optionnel pour tags candidats contextualisés |
| E1-US10 | [Associer et retirer des tags](./e1-us10-associer-retirer-tags.md) | E1-F5 | P1 | Aucun |
| E1-US11 | [Filtrer les contenus par tag](./e1-us11-filtrer-contenus-par-tag.md) | E1-F5 | P1 | Aucun |
| E1-US12 | [Distinguer les tags homonymes](./e1-us12-distinguer-tags-homonymes.md) | E1-F5 | P1 | S3 optionnel pour contextualisation |
| E1-US13 | [Fusionner des tags](./e1-us13-fusionner-tags.md) | E1-F5 | P1 | S3 optionnel pour proposition de fusion |
| E1-US14 | [Créer un lien simple entre notions](./e1-us14-creer-lien-simple-notions.md) | E1-F6 | P1 | Aucun |
| E1-US15 | [Modifier ou supprimer un lien simple](./e1-us15-modifier-supprimer-lien-simple.md) | E1-F6 | P1 | Aucun |
| E1-US16 | [Voir les relations directes d'une notion](./e1-us16-voir-relations-directes-notion.md) | E1-F7 | P1 | Aucun |
| E1-US17 | [Explorer une cartographie relationnelle simple](./e1-us17-explorer-cartographie-relationnelle.md) | E1-F7 | P1 | Aucun |
| E1-US18 | [Afficher l'arbre global de progression](./e1-us18-afficher-arbre-global-progression.md) | E1-F8 | P0 | Aucun |
| E1-US19 | [Afficher une vue contextuelle de l'arbre](./e1-us19-afficher-vue-contextuelle-arbre.md) | E1-F8 | P0 | Aucun |
| E1-US20 | [Afficher la maîtrise dans la structure](./e1-us20-afficher-maitrise-structure.md) | E1-F9 | P0 | Aucun, dépendance produit E10 |
| E1-US21 | [Afficher les notions fragiles ou à revoir](./e1-us21-afficher-notions-fragiles-a-revoir.md) | E1-F10 | P0 | Aucun, dépendances produit E10 et E7 |

## Règles de lecture pour les fichiers US

Chaque fichier précise :

- le besoin utilisateur ;
- les données produit attendues ;
- les règles métier ;
- le parcours nominal ;
- les cas limites ;
- les critères d'acceptation ;
- les dépendances produit ou modules externes quand elles existent.

Les fichiers ne décrivent pas de base de données, d'API, de framework, de composants UI ou de logique d'implémentation.
