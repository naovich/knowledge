# E2 — Import et ingestion de sources

## Objectif détaillé

Transformer des sources brutes en contenus pédagogiques exploitables, traçables et prêts à être rattachés à l’apprentissage.

## Positionnement

E2 couvre l’entrée des sources dans Knowledge : import, préparation documentaire, analyse sémantique agnostique, contextualisation pédagogique, rattachement et traçabilité.

## Vocabulaire de référence

| Terme | Définition détaillée |
|---|---|
| Source importée | Texte, fichier, page web, média ou image fourni pour analyse. |
| Extraction | Récupération du contenu exploitable d’une source. |
| Bloc citable | Passage stable permettant de relier une information à son origine. |
| Traçabilité de source | Lien conservé entre une information et la source précise qui la justifie. |
| Analyse sémantique agnostique | Résumé, idées clés, notions candidates, tags candidats ou liens candidats produits sans connaître l’existant Knowledge. |
| Contextualisation pédagogique | Qualification ou proposition produite à partir des notions candidates et du contexte Knowledge. |

## Règles structurelles globales

- Une source importée possède un nom affiché, un type et une origine.
- Les résultats d’analyse sont des propositions tant qu’ils ne sont pas intégrés.
- Les informations dérivées d’une source conservent une origine consultable.
- L’utilisateur garde la décision finale sur rattachement, intégration, fusion ou rejet.

## Découpage détaillé

| ID | User story détaillée | Source backlog | Priorité | Module externe |
|---|---|---|---:|---|
| E2-US01 | [Importer un texte brut](./e2-us01-importer-un-texte-brut.md) | E2-F1 | P0 | S1 |
| E2-US02 | [Importer un PDF](./e2-us02-importer-un-pdf.md) | E2-F2 | P0 | S1 |
| E2-US03 | [Afficher le contenu extrait d’une source importée](./e2-us03-afficher-le-contenu-extrait-dune-source-importee.md) | E2-F3 | P0 | S1 |
| E2-US04 | [Détecter les chapitres et sections](./e2-us04-detecter-les-chapitres-et-sections.md) | E2-F4 | P1 | S1 |
| E2-US05 | [Afficher les notions importantes détectées](./e2-us05-afficher-les-notions-importantes-detectees.md) | E2-F5 | P0 | S2 + S3 |
| E2-US06 | [Générer un résumé depuis une source](./e2-us06-generer-un-resume-depuis-une-source.md) | E2-F6 | P0 | S2 |
| E2-US07 | [Rattacher une source à un élément de connaissance existant](./e2-us07-rattacher-une-source-a-un-element-de-connaissance-existant.md) | E2-F7 | P1 | Aucun |
| E2-US08 | [Conserver le lien entre contenu généré et source originale](./e2-us08-conserver-le-lien-entre-contenu-genere-et-source-originale.md) | E2-F9 | P0 | S1 |
| E2-US09 | [Importer un fichier DOC ou DOCX](./e2-us09-importer-un-fichier-doc-ou-docx.md) | E2-F10 | P1 | S1 |
| E2-US10 | [Importer une page web](./e2-us10-importer-une-page-web.md) | E2-F11 | P2 | S1 |
| E2-US11 | [Importer une vidéo ou un audio](./e2-us11-importer-une-video-ou-un-audio.md) | E2-F12 | P2 | S1 |
| E2-US12 | [Importer une image ou un schéma](./e2-us12-importer-une-image-ou-un-schema.md) | E2-F13 | P2 | S1 |
| E2-US13 | [Proposer le rattachement des notions détectées aux cours existants](./e2-us13-proposer-rattachement-notions-detectees-cours-existants.md) | E2-F14 | P1 | S3 |

## Fichiers US

- [E2-US01 — Importer un texte brut](./e2-us01-importer-un-texte-brut.md)
- [E2-US02 — Importer un PDF](./e2-us02-importer-un-pdf.md)
- [E2-US03 — Afficher le contenu extrait d’une source importée](./e2-us03-afficher-le-contenu-extrait-dune-source-importee.md)
- [E2-US04 — Détecter les chapitres et sections](./e2-us04-detecter-les-chapitres-et-sections.md)
- [E2-US05 — Afficher les notions importantes détectées](./e2-us05-afficher-les-notions-importantes-detectees.md)
- [E2-US06 — Générer un résumé depuis une source](./e2-us06-generer-un-resume-depuis-une-source.md)
- [E2-US07 — Rattacher une source à un élément de connaissance existant](./e2-us07-rattacher-une-source-a-un-element-de-connaissance-existant.md)
- [E2-US08 — Conserver le lien entre contenu généré et source originale](./e2-us08-conserver-le-lien-entre-contenu-genere-et-source-originale.md)
- [E2-US09 — Importer un fichier DOC ou DOCX](./e2-us09-importer-un-fichier-doc-ou-docx.md)
- [E2-US10 — Importer une page web](./e2-us10-importer-une-page-web.md)
- [E2-US11 — Importer une vidéo ou un audio](./e2-us11-importer-une-video-ou-un-audio.md)
- [E2-US12 — Importer une image ou un schéma](./e2-us12-importer-une-image-ou-un-schema.md)
- [E2-US13 — Proposer le rattachement des notions détectées aux cours existants](./e2-us13-proposer-rattachement-notions-detectees-cours-existants.md)
