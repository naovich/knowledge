# E3 — Création de cours assistée par IA

## Objectif détaillé

Permettre à l’IA de générer un cours structuré depuis un sujet, une source ou plusieurs sources.

## Positionnement

E3 utilise les objets de connaissance existants pour créer cours, modules, chapitres, sections, notions, tags, liens simples et contenus pédagogiques.

## Vocabulaire de référence

| Terme | Définition détaillée |
|---|---|
| Plan de cours | Structure progressive proposée avant génération ou intégration. |
| Corpus de sources | Ensemble de sources utilisées ensemble pour produire un cours. |
| Mode validation manuelle | Mode où l’utilisateur valide avant intégration. |
| Mode intégration automatique | Mode où l’IA intègre puis notifie l’utilisateur. |
| Origine IA | Indication qu’une information vient de la connaissance générée par l’IA. |

## Règles structurelles globales

- Un cours généré a un domaine de rattachement.
- Le niveau cible influence la profondeur et le vocabulaire.
- Les contenus générés depuis des sources conservent leur traçabilité.
- Les ajouts automatiques restent identifiables, masquables, modifiables et supprimables.
- Les tags et liens simples générés respectent les règles de structure.

## Découpage détaillé

| ID | User story détaillée | Source backlog | Priorité | Module externe |
|---|---|---|---:|---|
| E3-US01 | [Générer un plan de cours depuis un sujet](./e3-us01-generer-un-plan-de-cours-depuis-un-sujet.md) | E3-F1 | P0 | S3 |
| E3-US02 | [Générer un plan depuis une ou plusieurs sources](./e3-us02-generer-un-plan-depuis-une-ou-plusieurs-sources.md) | E3-F2 | P0 | S1 + S2 + S3 |
| E3-US03 | [Générer et intégrer une structure complète de cours](./e3-us03-generer-et-integrer-une-structure-complete-de-cours.md) | E3-F3 | P0 | S3 |
| E3-US04 | [Générer un cours en compréhension initiale](./e3-us04-generer-un-cours-en-comprehension-initiale.md) | E3-F4 | P0 | S3 |
| E3-US05 | [Générer un cours en mode 80/20](./e3-us05-generer-un-cours-en-mode-80-20.md) | E3-F5 | P0 | S3 |
| E3-US06 | [Générer un cours approfondi](./e3-us06-generer-un-cours-approfondi.md) | E3-F6 | P1 | S3 |
| E3-US07 | [Adapter le contenu au niveau utilisateur](./e3-us07-adapter-le-contenu-au-niveau-utilisateur.md) | E3-F7 | P1 | S3 |
| E3-US08 | [Générer des exemples](./e3-us08-generer-des-exemples.md) | E3-F8 | P0 | S3 |
| E3-US09 | [Générer des fiches de révision](./e3-us09-generer-des-fiches-de-revision.md) | E3-F9 | P1 | S3 |
| E3-US10 | [Générer des images pédagogiques](./e3-us10-generer-des-images-pedagogiques.md) | E3-F10 | P2 | S5 |
| E3-US11 | [Générer un mode audio](./e3-us11-generer-un-mode-audio.md) | E3-F11 | P2 | S5 |
| E3-US12 | [Générer un mode vidéo simple](./e3-us12-generer-un-mode-video-simple.md) | E3-F12 | P2 | S5 |
| E3-US13 | [Générer des cas pratiques](./e3-us13-generer-des-cas-pratiques.md) | E3-F13 | P1 | S3 |

## Fichiers US

- [E3-US01 — Générer un plan de cours depuis un sujet](./e3-us01-generer-un-plan-de-cours-depuis-un-sujet.md)
- [E3-US02 — Générer un plan depuis une ou plusieurs sources](./e3-us02-generer-un-plan-depuis-une-ou-plusieurs-sources.md)
- [E3-US03 — Générer et intégrer une structure complète de cours](./e3-us03-generer-et-integrer-une-structure-complete-de-cours.md)
- [E3-US04 — Générer un cours en compréhension initiale](./e3-us04-generer-un-cours-en-comprehension-initiale.md)
- [E3-US05 — Générer un cours en mode 80/20](./e3-us05-generer-un-cours-en-mode-80-20.md)
- [E3-US06 — Générer un cours approfondi](./e3-us06-generer-un-cours-approfondi.md)
- [E3-US07 — Adapter le contenu au niveau utilisateur](./e3-us07-adapter-le-contenu-au-niveau-utilisateur.md)
- [E3-US08 — Générer des exemples](./e3-us08-generer-des-exemples.md)
- [E3-US09 — Générer des fiches de révision](./e3-us09-generer-des-fiches-de-revision.md)
- [E3-US10 — Générer des images pédagogiques](./e3-us10-generer-des-images-pedagogiques.md)
- [E3-US11 — Générer un mode audio](./e3-us11-generer-un-mode-audio.md)
- [E3-US12 — Générer un mode vidéo simple](./e3-us12-generer-un-mode-video-simple.md)
- [E3-US13 — Générer des cas pratiques](./e3-us13-generer-des-cas-pratiques.md)
