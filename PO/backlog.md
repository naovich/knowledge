# Knowledge — Backlog produit

## 1. Vision backlog

Ce backlog transforme le concept Knowledge en grandes épiques produit, features et premières user stories.

Knowledge est une plateforme d’apprentissage, de révision et de mémorisation assistée par IA. Le produit permet de transformer des sources brutes en parcours d’apprentissage structurés, interactifs, évaluables et révisables dans le temps.

## 2. Légende

### Priorités

| Priorité | Signification |
|---|---|
| P0 | Fondamental pour l’application finale |
| P1 | Important pour l’application finale |
| P2 | Avancé ou différenciant |
| P3 | Extension future du produit |

### Statuts

| Statut | Signification |
|---|---|
| À cadrer | Besoin encore flou |
| Prêt PO | Fonctionnalité compréhensible côté produit |
| À découper | Nécessite des tickets plus petits |
| À réaliser | Fonctionnalité attendue dans l’application finale |
| Extension | Fonctionnalité avancée ou future de l’application finale |


### Couverture module externe

La colonne `Module externe` indique si une feature s'appuie sur une capacité réutilisable identifiée dans `PO/modules-techniques-codex.md`.

| Valeur | Signification |
|---|---|
| Aucun | La feature reste couverte par l'application Knowledge. |
| S1 | Document Preparation API. |
| S2 | Semantic Analysis API. |
| S3 | Learning Context API. |
| S4 | Research & Critique API. |
| S5 | Media Generation API. |
| Sx + Sy | Plusieurs modules externes participent à la feature. |
| Sx optionnel | Le module peut aider, mais la feature reste principalement applicative. |

## 3. Glossaire transverse

Ce glossaire centralise les concepts qui traversent plusieurs épiques. Les définitions précises restent dans chaque US concernée.

### Objets de connaissance

| Terme | Définition courte | Épique propriétaire |
|---|---|---|
| Domaine | Grand espace regroupant des cours autour d’un sujet majeur. | E1 |
| Cours | Contenu structuré rattaché à un domaine. | E1 |
| Module / Chapitre / Section | Niveaux hiérarchiques d’un cours. | E1 |
| Notion | Unité pédagogique minimale, apprenable, évaluable, révisable. | E1 |
| Tag | Étiquette contextualisée ajoutée à un contenu pour le classer, le filtrer ou le retrouver en dehors de la hiérarchie domaine/cours/module/chapitre/section/notion. | E1 |
| Source | Origine d’un contenu : document, livre, page web, vidéo, audio, ressource externe ou connaissance générée par l’IA. | E2 |
| Livre | Source longue pouvant générer un parcours d’étude dédié. | E11 |
| Parcours | Concept navigationnel : chemin de progression recommandé à travers un ou plusieurs cours. **N’est pas une entité stockée ni un niveau hiérarchique.** Peut être suggéré par l’IA ou matérialisé dans un contexte précis (E11 parcours livre, E12 parcours selon prérequis). | concept transverse |

### Contenus utilisateur et IA

| Terme | Définition courte | Épique propriétaire |
|---|---|---|
| Note | Contenu personnel autonome créé ou validé par l’utilisateur, lisible indépendamment du contenu auquel il peut être lié. | E4 |
| Fiche | Contenu synthétique structuré généré par IA, modifiable. | E4 |
| Flashcard | Objet d'apprentissage contenant une question, une réponse attendue, les réponses de l'utilisateur, un score de maîtrise et une prochaine date de révision. | E7 |
| Annotation personnelle | Commentaire court ajouté par l’utilisateur sur un passage précis d’un contenu. Dépend du contenu annoté et sert à signaler une remarque, un doute, une nuance ou un repère local. | E4 |
| Annotation critique | Remarque IA signalant obsolescence, contradiction ou nuance. | E9 |
| Proposition d’ajout | Ajout suggéré par l’IA en mode validation manuelle. | E8 |

### Maîtrise et progression

| Terme | Définition courte | Épique propriétaire |
|---|---|---|
| Niveau cible | Niveau de profondeur attendu pour un cours, une notion ou un objectif d’apprentissage : débutant, intermédiaire, avancé ou expert. | E10 |
| Score de maîtrise | Valeur calculée représentant la maîtrise d’un contenu par rapport au niveau cible actuel. | E10 |
| Niveau de maîtrise | Niveau qualitatif d’apprentissage d’une notion, dérivé du score de maîtrise. | E10 |
| Pourcentage de maîtrise | Représentation chiffrée indiquant à quel point l’utilisateur maîtrise un contenu par rapport au niveau cible actuel. | E10 |
| État de maîtrise | Statut qualitatif lié au pourcentage : non commencé, découverte, fragile, en progression, maîtrisé, avancé. | E10 |
| Notion fragile | Notion dont le niveau de maîtrise est faible ou en baisse. | E10 |

### Visualisations

| Terme | Définition courte | Épique propriétaire |
|---|---|---|
| Arbre de progression | Représentation hiérarchique de la structure pédagogique, affichable en vue globale de la bibliothèque ou en vue détaillée par domaine, cours, module ou chapitre. | E1 |
| Cartographie relationnelle | Vue simple des liens entre notions. Elle montre quelles notions sont connectées, sans qualifier précisément la nature du lien. | E1 |
| Knowledge Graph | Graphe de connaissance avec relations typées entre notions. Il indique la nature des liens et permet de calculer des prérequis, trous de connaissance et parcours recommandés. | E12 |
| Carte de progression | Visualisation gamifiée de l’arbre, avec thème, zoom et points d’interaction. | E14 |

### Capacités transverses

| Terme | Définition courte | Utilisée dans |
|---|---|---|
| Analyse sémantique agnostique | Capacité IA à résumer, extraire des idées clés, notions candidates, tags candidats et liens simples sans connaître Knowledge. | E2, E11 |
| Contextualisation pédagogique | Capacité IA à interpréter une analyse sémantique par rapport aux cours, notions, tags, objectifs et maîtrise utilisateur. | E2, E3, E8, E11 |
| Validation manuelle / Enrichissement automatique | Modes de gouvernance des ajouts IA. | E8 |
| Traçabilité de source | Lien conservé entre une information du système et la source précise qui la justifie : document, livre, page web, vidéo, audio, passage, chapitre, extrait ou connaissance générée par l’IA. | E2, E8, E9, E11 |

---

# Épique 1 — Gestion des domaines et connaissances

## Objectif

Permettre à l’utilisateur de créer, organiser, structurer et naviguer dans ses connaissances.

## Description

L’utilisateur doit pouvoir créer des domaines, cours, modules, chapitres, sections et notions. Cette structure doit être suffisamment souple pour couvrir tous les domaines : informatique, mathématiques, histoire, langues, sciences, culture générale, etc. Le parcours n’est pas un niveau hiérarchique : c’est un chemin recommandé à travers les cours, traité comme concept navigationnel (cf. glossaire).

## Frontières avec d’autres épiques

- **Arbre de progression (E1) vs Carte de progression (E14)** : l’arbre représente la structure pédagogique réelle. La carte de progression est sa visualisation gamifiée (habillage thématique, zoom, points d’apprentissage), gérée par l’épique 14.
- **Cartographie relationnelle (E1) vs Knowledge Graph (E12)** : E1 couvre les relations simples entre notions et un affichage de base. E12 couvre l’exploitation avancée du graphe : relations typées, prérequis, trous de connaissance, parcours recommandés.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E1-F1 | Créer un domaine | P0 | À réaliser | Aucun |
| E1-F2 | Créer un cours dans un domaine | P0 | À réaliser | Aucun |
| E1-F3 | Créer des modules, chapitres, sections et notions | P0 | À réaliser | Aucun |
| E1-F4 | Modifier, déplacer et supprimer les éléments de connaissance | P0 | À réaliser | Aucun |
| E1-F5 | Ajouter des tags aux contenus | P1 | À réaliser | S2 + S3 optionnel |
| E1-F6 | Définir des liens entre notions | P1 | À découper | Aucun |
| E1-F7 | Afficher une cartographie relationnelle des connaissances | P1 | À découper | Aucun |
| E1-F8 | Afficher un arbre de progression des connaissances | P0 | À réaliser | Aucun |
| E1-F9 | Afficher le niveau de maîtrise par notion | P0 | À réaliser | Aucun |
| E1-F10 | Afficher les notions fragiles ou à revoir | P0 | À réaliser | Aucun |

## User stories

### E1-US1 — Créer un domaine

En tant qu’utilisateur, je veux créer un domaine afin d’organiser mes apprentissages par grands sujets.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Domaine | Grand espace regroupant des cours autour d’un sujet majeur. C’est le terme PO officiel à utiliser dans le backlog et l’interface. |
| Bibliothèque | Espace où l’utilisateur retrouve l’ensemble de ses domaines et cours. |
| Cours | Contenu structuré rattaché à un domaine. |

**Critères d’acceptation**

- L’utilisateur peut créer un domaine avec un nom.
- L’utilisateur peut renseigner les informations de base du domaine.
- Le domaine apparaît dans sa bibliothèque.
- Le domaine peut contenir plusieurs cours.

![E1-US1 — Créer et gérer un domaine](./assets/us/e1-us1-creer-gerer-domaine-connaissance.png)

### E1-US2 — Créer un cours structuré

En tant qu’utilisateur, je veux créer un cours dans un domaine afin de structurer un sujet précis.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Cours | Ensemble structuré permettant d’apprendre un sujet précis dans un domaine. |
| Module | Grande partie d’un cours regroupant plusieurs chapitres. |
| Chapitre | Partie pédagogique d’un module pouvant contenir des sections. |
| Section | Sous-partie d’un chapitre pouvant contenir des notions. |
| Notion | Unité pédagogique minimale pouvant être apprise, évaluée, révisée et maîtrisée. Une notion peut contenir des éléments internes comme une définition, une explication, des exemples, des pièges, des questions ou des sources, mais ces éléments ne constituent pas un niveau hiérarchique principal. |

**Règles de structure**

- La structure peut être créée vide ou partiellement remplie, puis complétée progressivement.
- Un cours peut contenir zéro, un ou plusieurs modules.
- Un module peut contenir zéro, un ou plusieurs chapitres.
- Un chapitre peut contenir zéro, une ou plusieurs sections.
- Une section peut contenir zéro, une ou plusieurs notions.
- La notion reste le niveau hiérarchique le plus fin dans la structure principale.
- Les éléments internes d’une notion ne sont pas affichés comme un niveau hiérarchique supplémentaire.

**Critères d’acceptation**

- L’utilisateur peut créer un cours dans un domaine, même si le cours ne contient pas encore de module.
- L’utilisateur peut compléter progressivement la structure du cours.
- L’utilisateur peut ajouter, modifier, déplacer ou supprimer des modules, chapitres, sections et notions.

![E1-US2 — Créer un cours structuré](./assets/us/e1-us2-creer-cours-structure.png)


### E1-US3 — Visualiser un arbre de progression des connaissances

En tant qu’utilisateur, je veux voir mes connaissances sous forme d’arbre de progression afin de visualiser la hiérarchie, les branches, les niveaux, les couleurs et les pourcentages de maîtrise.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Arbre de progression | Représentation hiérarchique et visuelle de l’avancement dans les connaissances, de la bibliothèque globale jusqu’aux notions. |
| Vue globale | Vue de l’arbre affichant l’ensemble des domaines de la bibliothèque et leur progression. |
| Vue contextuelle | Vue de l’arbre centrée sur un domaine, un cours, un module ou un chapitre précis. |
| Branche | Partie de l’arbre représentant un domaine, un cours, un module, un chapitre, une section ou un groupe de notions. |
| Nœud | Élément affiché dans l’arbre, comme un domaine, un cours, un module, un chapitre, une section ou une notion. |
| Niveau cible | Niveau de profondeur attendu pour le contenu affiché : débutant, intermédiaire, avancé ou expert. |
| Niveau de maîtrise | Niveau qualitatif indiquant l’état d’apprentissage d’un contenu par rapport au niveau cible actuel. |
| Pourcentage de maîtrise | Valeur chiffrée représentant la progression de maîtrise d’un contenu par rapport au niveau cible actuel. |
| État de maîtrise | Statut qualitatif lié au pourcentage de maîtrise et au contexte d’apprentissage : non commencé, découverte, fragile, en progression, maîtrisé ou avancé. |

**Règles de structure**

- L’arbre de progression est global à la bibliothèque : il peut afficher tous les domaines de l’utilisateur.
- L’utilisateur peut ouvrir un domaine, un cours, un module ou un chapitre pour afficher une vue plus détaillée.
- L’arbre respecte la hiérarchie E1 : domaine, cours, module, chapitre, section, notion.
- Une vue contextuelle ne crée pas un nouvel arbre : elle affiche une partie de l’arbre global.
- La notion reste le niveau le plus fin affiché dans l’arbre.
- Le niveau et le pourcentage de maîtrise affichés dans l’arbre sont calculés par rapport au niveau cible actuel du cours ou de l’objectif d’apprentissage.

**Critères d’acceptation**

- L’arbre peut afficher une vue globale de la bibliothèque avec tous les domaines de l’utilisateur.
- L’arbre peut afficher une vue détaillée centrée sur un domaine, un cours, un module ou un chapitre.
- L’arbre affiche la hiérarchie des domaines, cours, modules, chapitres, sections et notions.
- Les branches permettent de comprendre la progression dans un domaine ou un cours.
- Chaque nœud affiche un niveau de maîtrise.
- Chaque nœud affiche un pourcentage de maîtrise.
- L’arbre indique le niveau cible utilisé pour interpréter les scores quand il est nécessaire de lever l’ambiguïté.
- Les couleurs indiquent l’état de maîtrise : non commencé, découverte, fragile, en progression, maîtrisé ou avancé.
- L’utilisateur peut cliquer sur un nœud pour ouvrir le domaine, le cours, le module, le chapitre, la section ou la notion correspondant.

### E1-US4 — Visualiser une cartographie relationnelle simple

En tant qu’utilisateur, je veux visualiser les liens simples entre notions afin de comprendre comment elles sont connectées.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Cartographie relationnelle | Vue simple des liens entre notions. Elle montre quelles notions sont connectées, sans qualifier précisément la nature du lien. |
| Nœud | Élément représenté dans la cartographie, généralement une notion. |
| Lien simple | Relation non typée entre deux notions, indiquant une connexion sans préciser sa nature. |
| Source associée | Origine liée à une notion : document, livre, page web, vidéo, ressource externe ou connaissance générée par l’IA. |

**Règles de structure**

- E1-US4 ne couvre que des relations simples, non typées.
- Les relations typées (prérequis, dépendance, contradiction, approfondissement, etc.), la détection des trous de connaissance et les parcours selon prérequis sont gérés par l’épique 12.
- Une connaissance générée par l’IA peut être une source associée, mais elle doit rester identifiable comme origine IA.

**Critères d’acceptation**

- La cartographie affiche les notions sous forme de nœuds reliés entre eux.
- Les liens entre notions sont représentés sans typage avancé.
- L’utilisateur peut sélectionner une notion pour voir ses relations directes.
- Les sources associées à une notion sont consultables quand elles existent.

### E1-US5 — Organiser les contenus avec des tags

En tant qu’utilisateur, je veux ajouter des tags aux contenus afin de les retrouver, filtrer et regrouper en dehors de la hiérarchie principale.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Tag | Étiquette contextualisée ajoutée à un contenu pour le classer, le filtrer ou le retrouver en dehors de la hiérarchie domaine/cours/module/chapitre/section/notion. |
| Contenu taggable | Domaine, cours, module, chapitre, section, notion, fiche ou note pouvant recevoir un ou plusieurs tags. |
| Portée de tag | Contexte dans lequel un tag est défini : globale, domaine, cours ou autre périmètre choisi par le produit. |
| Homonymie de tag | Cas où deux tags ont le même libellé mais désignent des concepts différents selon leur domaine ou leur contexte. |
| Fusion de tags | Action consistant à remplacer plusieurs tags distincts par un seul tag final, en rattachant au tag final tous les contenus associés aux tags fusionnés. |
| Fusion automatique de tags | Fusion déclenchée par l’IA en mode automatique uniquement lorsque l’équivalence de sens est très fiable. Elle doit être tracée, notifiée et réversible. |
| Filtre par tag | Vue ou recherche affichant uniquement les contenus associés à un tag précis, en tenant compte de son identifiant et de sa portée, pas seulement de son libellé. |
| Regroupement transverse | Ensemble de contenus reliés par un même tag contextualisé, même s’ils appartiennent à des domaines ou cours différents. |

**Règles de structure**

- Les tags ne modifient pas la hiérarchie pédagogique principale.
- Un contenu peut avoir zéro, un ou plusieurs tags.
- Un même tag peut être utilisé sur plusieurs types de contenus.
- Un tag peut regrouper des contenus provenant de plusieurs domaines ou cours.
- Deux tags peuvent avoir le même libellé tout en restant distincts si leur sens ou leur portée diffère.
- Un regroupement transverse doit utiliser l’identifiant du tag, pas seulement son libellé, afin d’éviter de fusionner des homonymes.
- La fusion de deux tags homonymes doit être explicite et validée par l’utilisateur.
- Toute fusion de tags doit conserver un historique permettant de comprendre quels tags ont été remplacés.

**Critères d’acceptation**

- L’utilisateur peut créer un tag.
- L’utilisateur peut renommer ou supprimer un tag.
- L’utilisateur peut associer un ou plusieurs tags à un contenu taggable.
- L’utilisateur peut retirer un tag d’un contenu.
- L’utilisateur peut filtrer ou rechercher les contenus par tag.
- Si plusieurs tags ont le même libellé, l’interface doit permettre de distinguer leur portée ou leur contexte.
- L’utilisateur peut confirmer ou refuser une proposition de fusion de tags.
- L’utilisateur peut consulter l’historique d’une fusion de tags.
- La suppression d’un tag retire l’étiquette des contenus associés sans supprimer les contenus eux-mêmes.

---

# Épique 2 — Import et ingestion de sources

## Objectif

Transformer des sources brutes en contenus pédagogiques exploitables.

## Description

L’utilisateur doit pouvoir importer des PDF, fichiers DOC/DOCX, livres, textes, pages web, vidéos, audios, images ou notes personnelles. Le système doit analyser ces sources, détecter les structures et proposer une intégration dans la base de connaissances.

## Frontières avec d’autres épiques

- **Analyse sémantique vs contextualisation pédagogique** : S2 extrait les notions, idées clés, tags et liens candidats depuis une source préparée. S3 utilise ces résultats avec le contexte Knowledge pour qualifier les notions, proposer des rapprochements et suggérer des rattachements.
- **Livre (E11)** : l’import d’un livre passe par E2 mais son étude comme parcours est gérée par l’épique 11.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E2-F1 | Importer du texte brut | P0 | À réaliser | S1 |
| E2-F2 | Importer un PDF | P0 | À réaliser | S1 |
| E2-F3 | Afficher le contenu extrait d’une source importée | P0 | À réaliser | S1 |
| E2-F4 | Détecter les chapitres et sections | P1 | À découper | S1 |
| E2-F5 | Afficher les notions importantes détectées après analyse de source | P0 | À réaliser | S2 + S3 |
| E2-F6 | Générer un résumé depuis une source | P0 | À réaliser | S2 |
| E2-F7 | Rattacher une source à un élément de connaissance existant | P1 | À cadrer | Aucun |
| E2-F8 | Qualifier les notions détectées par rapport aux connaissances existantes | P1 | Capacité contextualisée utilisée par E2-US05 et E2-US13 | S3 |
| E2-F9 | Conserver le lien entre contenu généré et source originale | P0 | À réaliser | S1 |
| E2-F10 | Importer un fichier DOC ou DOCX | P1 | À cadrer | S1 |
| E2-F11 | Importer une page web | P2 | Extension | S1 |
| E2-F12 | Importer une vidéo ou un audio | P2 | Extension | S1 |
| E2-F13 | Importer une image ou un schéma | P2 | Extension | S1 |
| E2-F14 | Proposer le rattachement des notions détectées aux cours existants | P1 | À cadrer | S3 |

## User stories

### E2-US1 — Importer un texte

En tant qu’utilisateur, je veux coller un texte afin que Knowledge le transforme en contenu d’apprentissage.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Texte brut | Contenu textuel collé ou saisi sans structure pédagogique préalable. |
| Source originale | Contenu initial fourni par l’utilisateur avant traitement. |
| Contenu d’apprentissage | Contenu transformé pour être lu, compris, évalué ou révisé. |
| Résumé | Version synthétique d’une source. |
| Résultat IA | Contenu produit par l’IA à partir d’une source, consultable, modifiable, supprimable ou intégrable par l’utilisateur. |
| Arbre des notions à apprendre | Représentation hiérarchique des notions détectées dans une source que l’utilisateur ne connaît pas encore ou ne maîtrise pas suffisamment. |
| Rattachement à l’arbre de progression | Action consistant à relier les notions détectées dans une source à l’arbre de progression existant. |
| Notion inconnue | Notion détectée dans une source mais absente de la base de connaissances ou jamais étudiée par l’utilisateur. |
| Notion non maîtrisée | Notion détectée dans une source dont le niveau de maîtrise est insuffisant. |

**Critères d’acceptation**

- L’utilisateur peut coller un texte.
- Le système conserve la source originale.
- L’IA propose un résumé.
- L’IA détecte les notions importantes présentes dans le texte.
- L’IA distingue les notions déjà connues, inconnues ou non maîtrisées par l’utilisateur.
- L’IA propose un arbre des notions à apprendre à partir des notions inconnues ou non maîtrisées.
- L’IA peut proposer un rattachement des notions détectées à l’arbre de progression existant.
- L’utilisateur peut modifier, supprimer ou intégrer le résultat IA.

### E2-US2 — Importer un PDF

En tant qu’utilisateur, je veux importer un PDF afin de le transformer en cours ou support de révision.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| PDF | Document importé au format PDF. |
| Source importée | Fichier, texte, document, page web, média ou note personnelle ajouté au système afin d’être analysé et transformé en connaissances exploitables. |
| Extraction de contenu | Processus permettant de récupérer le contenu exploitable d’une source importée : texte, structure, passages, transcription, éléments visuels ou métadonnées utiles selon le type de source. |
| Structure de cours | Organisation proposée en modules, chapitres, sections et notions. |
| Support de révision | Contenu destiné à être relu, testé ou mémorisé. |
| Contrôle utilisateur | Actions permettant à l’utilisateur de modifier, supprimer ou intégrer une structure proposée par le système. |

**Critères d’acceptation**

- L’utilisateur peut importer un fichier PDF.
- Le système extrait le texte exploitable.
- L’IA détecte les parties importantes.
- Le système propose une structure de cours.
- L’utilisateur peut modifier, supprimer ou intégrer la structure proposée.

### Capacité interne E2 — Qualifier les notions détectées avec le contexte Knowledge

Cette capacité est utilisée pendant l’affichage des notions détectées et pendant la proposition de rattachement afin de produire un résultat contextualisé.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Notion déjà présente | Notion détectée dans une source et correspondant à une notion déjà enregistrée. |
| Notion proche | Notion détectée dans une source et proche d’une notion existante sans être strictement équivalente. |
| Connaissance existante | Notion, cours ou contenu déjà enregistré dans Knowledge. |
| Analyse sémantique agnostique | Résultat S2 contenant résumé, idées clés, notions candidates, tags candidats ou liens candidats. |
| Contextualisation pédagogique | Résultat S3 interprétant les notions candidates par rapport à l’existant Knowledge. |
| Résultat de comparaison | Statut affichable sur une notion détectée : nouvelle, proche, déjà présente ou incertaine. |

**Critères d’acceptation**

- Pendant `E2-US05`, S3 peut retourner pour chaque notion candidate un statut : nouvelle, proche, déjà présente ou incertaine.
- Pendant `E2-US13`, S3 peut proposer le bon emplacement de rattachement.
- Le résultat contextualisé indique la connaissance existante la plus proche quand elle existe.
- Knowledge consomme le résultat retourné par S3.

---

# Épique 3 — Création de cours assistée par IA

## Objectif

Permettre à l’IA de générer un cours structuré à partir d’un sujet, d’une source ou de plusieurs sources.

## Description

L’IA doit pouvoir créer un cours dans un domaine existant en utilisant la structure définie par E1 : modules, chapitres, sections, notions, tags et liens simples entre notions. Elle peut utiliser une ou plusieurs sources importées, par exemple plusieurs PDF, fichiers DOC/DOCX, pages web, livres ou notes personnelles, ainsi que la connaissance générée par l’IA quand elle est identifiée comme telle. Elle peut aussi générer des explications, des exemples, des fiches, des questions et différents modes d’apprentissage à partir d’un même contenu : mode lecture, mode audio et mode vidéo simple.

Le mode vidéo simple correspond à un format d’apprentissage composé de visuels explicatifs accompagnés d’une voix. Il ne s’agit pas nécessairement d’une vidéo complexe avec montage avancé, avatar ou animation lourde.

## Frontières avec d’autres épiques

- **Structure manuelle (E1) vs création assistée par IA (E3)** : E1 définit les objets de connaissance et les actions manuelles possibles. E3 utilise ces mêmes objets, mais l’action est effectuée par l’IA à la demande de l’utilisateur. L’IA peut créer un cours, ses modules, chapitres, sections et notions, ajouter des tags et définir des liens simples entre notions. Selon le mode choisi, l’intégration peut être validée avant ajout ou effectuée automatiquement avec notification utilisateur, contenu identifiable comme ajouté par IA et possibilité de masquer, modifier ou supprimer ce contenu.
- **Génération (E3) vs Consommation (E4)** : E3 produit les formats audio et vidéo simple. E4 les consomme dans l’expérience d’apprentissage.
- **Sources fournies (E3) vs recherche et critique (E8/E9)** : E3 génère un cours à partir du sujet et des sources disponibles. Si l’IA doit rechercher sur internet pour approfondir, vérifier une information potentiellement obsolète ou ajouter une connaissance récente, cette recherche relève de E8. Les remarques d’obsolescence, contradiction ou nuance sont affichées comme annotations critiques par E9.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E3-F1 | Générer un plan de cours depuis un sujet | P0 | À réaliser | S3 |
| E3-F2 | Générer un plan de cours depuis une ou plusieurs sources | P0 | À réaliser | S1 + S2 + S3 |
| E3-F3 | Générer et intégrer une structure de cours avec modules, chapitres, sections, notions, tags et liens simples | P0 | À réaliser | S3 |
| E3-F4 | Générer un cours en mode compréhension initiale | P0 | À réaliser | S3 |
| E3-F5 | Générer un cours en mode 80/20 | P0 | À réaliser | S3 |
| E3-F6 | Générer un cours approfondi | P1 | À cadrer | S3 |
| E3-F7 | Adapter le contenu au niveau utilisateur | P1 | À découper | S3 |
| E3-F8 | Générer des exemples | P0 | À réaliser | S3 |
| E3-F9 | Générer des fiches de révision | P1 | À cadrer | S3 |
| E3-F10 | Générer des images pédagogiques | P2 | Extension | S5 |
| E3-F11 | Générer un mode audio | P2 | Extension | S5 |
| E3-F12 | Générer un mode vidéo simple | P2 | Extension | S5 |
| E3-F13 | Générer des cas pratiques | P1 | À découper | S3 |

## User stories

### E3-US1 — Générer un cours depuis un sujet

En tant qu’utilisateur, je veux saisir un sujet afin que l’IA me propose un plan d’apprentissage.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Sujet | Thème saisi par l’utilisateur pour démarrer une création de cours. |
| Corpus de sources | Ensemble de sources utilisées ensemble pour générer un cours : PDF, DOC/DOCX, livre, page web, texte, note personnelle, média ou connaissance générée par l’IA. |
| Plan d’apprentissage | Structure proposée pour apprendre progressivement un sujet. |
| Structure de cours générée | Ensemble composé d’un domaine de rattachement, d’un cours, de modules, chapitres, sections, notions, tags et liens simples créés ou ajoutés par l’IA en utilisant le modèle E1. |
| Mode validation manuelle | Mode dans lequel l’utilisateur valide, modifie ou rejette la structure proposée par l’IA avant son intégration. |
| Mode intégration automatique | Mode dans lequel l’IA ajoute directement la structure générée, puis notifie l’utilisateur. Le contenu ajouté reste identifiable, masquable, modifiable et supprimable. |
| Niveau de départ | Niveau initial choisi par l’utilisateur avant génération du contenu. |
| Génération de cours | Création assistée par IA d’un contenu pédagogique structuré. |

**Critères d’acceptation**

- L’utilisateur saisit un sujet.
- L’utilisateur peut fournir une ou plusieurs sources pour générer le cours.
- L’utilisateur choisit un niveau de départ.
- L’IA propose un plan d’apprentissage.
- L’IA peut générer un plan ou un cours à partir de plusieurs sources combinées.
- Le système conserve le lien entre les contenus générés et les sources utilisées quand elles existent.
- Si une partie du contenu repose sur une connaissance générée par l’IA plutôt que sur une source externe, cette origine IA reste identifiable.
- L’IA peut créer un cours structuré dans un domaine existant, avec modules, chapitres, sections, notions, tags et liens simples entre notions.
- Quand l’IA ajoute un tag, elle respecte le modèle de tags défini par E1 : elle cherche les tags existants, réutilise un tag si le sens correspond, crée un tag contextualisé si nécessaire, ou propose une fusion si une fusion semble possible mais incertaine.
- En mode validation manuelle, l’IA ne fusionne pas deux tags existants sans confirmation utilisateur.
- En mode intégration automatique, l’IA peut fusionner automatiquement deux tags existants uniquement si l’équivalence de sens est très fiable.
- Toute fusion automatique de tags est tracée, notifiée à l’utilisateur et réversible.
- En mode validation manuelle, l’utilisateur peut accepter, modifier ou rejeter le plan avant intégration.
- En mode intégration automatique, l’IA peut intégrer le contenu généré puis notifier l’utilisateur.
- Tout contenu ajouté automatiquement par l’IA reste identifiable comme ajout IA.
- L’utilisateur peut masquer, modifier ou supprimer un contenu ajouté automatiquement par l’IA.
- L’utilisateur peut retirer un tag ajouté par l’IA sans supprimer le contenu associé.

### E3-US2 — Démarrer au niveau 0

En tant qu’utilisateur, je veux pouvoir dire “je veux comprendre ce sujet” afin de démarrer même sans avoir lu ou étudié le contenu.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Niveau 0 | Niveau de compréhension initiale avant lecture ou étude réelle. |
| Compréhension initiale | Mode d’entrée destiné à expliquer simplement un sujet sans prérequis. |
| Introduction simple | Première explication accessible d’un sujet. |
| Prérequis implicite | Connaissance supposée mais non encore maîtrisée par l’utilisateur. |
| Vocabulaire de base | Termes fondamentaux nécessaires pour commencer à comprendre un sujet. |

**Critères d’acceptation**

- Le système propose une introduction simple.
- Le système évite les prérequis implicites.
- L’IA peut expliquer le vocabulaire de base.
- L’utilisateur peut ensuite passer en mode découverte ou 80/20.

 
### E3-US3 — Générer une version 80/20

En tant qu’utilisateur, je veux obtenir une version 80/20 d’un cours afin de comprendre rapidement l’essentiel.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Version 80/20 | Version synthétique centrée sur les éléments les plus utiles pour comprendre rapidement. |
| Essentiel | Contenu prioritaire à connaître pour comprendre un sujet. |
| Utile | Contenu complémentaire qui améliore la compréhension sans être central. |
| Approfondissement | Contenu avancé destiné à aller plus loin. |
| Évaluation rapide | Test court permettant de vérifier la compréhension des notions essentielles. |

**Critères d’acceptation**

- L’IA identifie les notions les plus importantes.
- Le contenu généré est synthétique.
- Le système distingue essentiel, utile et approfondissement.
- Une évaluation rapide peut être générée à partir du contenu.

### E3-US4 — Générer un mode audio ou vidéo simple

En tant qu’utilisateur, je veux pouvoir transformer un contenu pédagogique en mode audio ou en mode vidéo simple afin d’apprendre en lisant, en écoutant ou en regardant.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Mode lecture | Format d’apprentissage où l’utilisateur lit le contenu pédagogique. |
| Mode audio | Format d’apprentissage où l’utilisateur écoute le contenu pédagogique. |
| Mode vidéo simple | Format d’apprentissage où l’utilisateur regarde une vidéo composée d’images, de textes ou de visuels explicatifs synchronisés avec l’audio. |
| Visuel explicatif | Image, texte, schéma ou illustration utilisé pour composer le mode vidéo simple et clarifier une notion. |

**Règles de structure**

- Un contenu pédagogique peut être consulté en mode lecture, mode audio ou mode vidéo simple.
- Le mode audio et le mode vidéo simple sont des formats complémentaires du contenu d’origine.
- Le mode vidéo simple reste volontairement léger : il peut être constitué d’images, de textes, de schémas ou d’illustrations synchronisés avec l’audio.
- Le contenu d’origine reste la référence principale.
- Les images ou visuels générés pour composer la vidéo peuvent être conservés par le système.
- Ces images ou visuels ne sont pas forcément consultables directement par l’utilisateur : l’utilisateur consulte principalement la vidéo finale.

**Critères d’acceptation**

- À partir d’un contenu pédagogique, le système peut générer une version mode audio.
- À partir d’un contenu pédagogique, le système peut générer une version mode vidéo simple.
- Le mode audio généré reste rattaché au contenu d’origine.
- Le mode vidéo simple reste rattaché au contenu d’origine.
- Le mode vidéo simple est composé d’images, de textes ou de visuels explicatifs synchronisés avec l’audio. Les images ou visuels utilisés pour composer la vidéo peuvent être conservés par le système sans être forcément affichés comme ressources indépendantes à l’utilisateur.
- La consultation effective de ces formats par l’utilisateur (lire, écouter, regarder) est gérée par l’épique 4.

---

# Épique 4 — Expérience d’apprentissage multimodale

## Objectif

Permettre à l’utilisateur d’apprendre selon plusieurs formats de consommation : lecture, audio, vidéo, fiche, focus, carte mentale ou arbre de connaissance. E4 est l’épique de la consommation des contenus pédagogiques.

## Frontières avec d’autres épiques

- **E4 vs E11 (livre)** : l’étude d’un livre comme parcours d’apprentissage dédié est gérée par E11. E4 fournit les modes de consommation génériques (lecture, fiche, focus, audio, vidéo, arbre).
- **E4 vs E5 (assistant IA)** : le mode chat contextualisé et le mode oral conversationnel sont gérés par E5.
- **E4 vs E6 (évaluation) / E7 (révision)** : l’évaluation orale et la révision orale sont gérées respectivement par E6 et E7. E4 ne couvre pas les modes interactifs orchestrés par l’IA.
- **E4 vs E3 (génération)** : E3 produit les formats audio et vidéo. E4 les consomme.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E4-F1 | Mode lecture | P0 | À réaliser | Aucun |
| E4-F2 | Mode fiche | P1 | À cadrer | Aucun |
| E4-F3 | Mode focus | P1 | À cadrer | Aucun |
| E4-F4 | Mode audio | P2 | Extension | S5 |
| E4-F5 | Mode vidéo | P3 | Extension | S5 |
| E4-F6 | Mode carte mentale | P2 | Extension | Aucun |
| E4-F7 | Mode arbre de connaissance | P0 | À réaliser | Aucun |
| E4-F8 | Prendre des notes pendant l’apprentissage | P1 | À cadrer | Aucun |

> Le mode livre est géré par l’épique 11. Le mode chat contextualisé est géré par l’épique 5.

## User stories

### E4-US1 — Lire un cours

En tant qu’utilisateur, je veux lire un cours structuré afin d’apprendre progressivement.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Mode lecture | Mode d’apprentissage principal pour consulter un cours. |
| Cours | Contenu organisé en modules, chapitres, sections et notions. |
| Notion importante | Notion mise en avant comme centrale dans un contenu. |
| Marqué comme lu | État indiquant que l’utilisateur a parcouru un contenu. |
| Action contextuelle | Action disponible depuis le cours, comme poser une question ou lancer une évaluation. |

**Critères d’acceptation**

- Le cours affiche modules, chapitres et sections.
- Les notions importantes sont mises en évidence.
- L’utilisateur peut marquer une partie comme lue.
- L’utilisateur peut lancer une question ou une évaluation depuis le cours.

### E4-US2 — Prendre des notes pendant l’apprentissage

En tant qu’utilisateur, je veux prendre des notes pendant que j’apprends afin de conserver mes réflexions personnelles, mes incompréhensions, mes rappels et les éléments importants à revoir.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Note | Contenu personnel autonome créé ou validé par l’utilisateur pendant son apprentissage. |
| Note liée | Note rattachée à un domaine, cours, chapitre, section, notion, livre, réponse IA ou correction d’évaluation. |
| Annotation personnelle | Commentaire court ajouté par l’utilisateur sur un passage précis d’un contenu. |
| Transformation en note | Action permettant de convertir une réponse IA, un passage, une correction ou un élément de cours en note personnelle. |
| Fiche | Contenu synthétique et structuré généré par l’IA pour faciliter la révision, que l’utilisateur peut modifier. |
| Transformation en fiche | Action permettant de convertir une note, une réponse IA, un passage ou une correction en fiche de révision. |

**Règles de structure**

- Une note peut être créée librement par l’utilisateur.
- Une note peut être liée à un élément de la structure : domaine, cours, chapitre, section ou notion.
- Une note peut aussi être liée à un livre, une réponse IA ou une correction d’évaluation.
- Une note ne remplace pas une notion.
- Une fiche est différente d’une note : la fiche est structurée pour la révision, alors que la note est personnelle et libre.
- Une fiche peut être générée par l’IA puis modifiée par l’utilisateur.

**Critères d’acceptation**

- L’utilisateur peut créer une note depuis un cours, un chapitre, une section ou une notion.
- L’utilisateur peut créer une note depuis une réponse IA.
- L’utilisateur peut retrouver les notes liées à un contenu.
- L’utilisateur peut modifier ou supprimer une note.
- L’utilisateur peut demander à l’IA de générer une fiche à partir d’une note, d’une réponse IA, d’un passage ou d’une correction.
- L’utilisateur peut modifier une fiche générée par l’IA.

---

# Épique 5 — Assistant IA pédagogique

## Objectif

Créer un tuteur IA capable d’expliquer, reformuler, questionner, corriger et accompagner l’utilisateur.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E5-F1 | Chat IA contextualisé | P0 | À réaliser | S3 |
| E5-F2 | Explication simple | P0 | À réaliser | S3 |
| E5-F3 | Reformulation par niveau | P0 | À réaliser | S3 |
| E5-F4 | Analogies et exemples | P0 | À réaliser | S3 |
| E5-F5 | Questions de compréhension | P0 | À réaliser | S3 |
| E5-F6 | Correction intelligente d’une réponse | P0 | À réaliser | S3 |
| E5-F7 | Mode socratique | P1 | À cadrer | S3 |
| E5-F8 | Détection des incompréhensions | P1 | À découper | S3 |
| E5-F9 | Proposition de révision suivante | P1 | À cadrer | S3 |
| E5-F10 | Mode oral | P2 | Extension | S3 + S5 |
| E5-F11 | Mode examen oral | P2 | Extension | S3 + S5 |

## User stories

### E5-US1 — Poser une question sur un cours

En tant qu’utilisateur, je veux poser une question à l’IA sur le cours courant afin de mieux comprendre une notion.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Chat IA | Interface conversationnelle permettant d’interagir avec l’assistant IA. |
| Cours courant | Cours actuellement consulté par l’utilisateur. |
| Notion active | Notion sélectionnée ou actuellement étudiée. |
| Contexte du cours | Ensemble des informations utilisées par l’IA pour répondre de manière ciblée. |
| Fiche | Synthèse réutilisable pour la révision. |

**Critères d’acceptation**

- Le chat connaît le domaine, le cours et la notion active.
- La réponse utilise le contexte du cours.
- L’utilisateur peut demander une explication plus simple ou plus avancée.
- L’utilisateur peut transformer une réponse IA en note ou demander la génération d’une fiche modifiable.

### E5-US2 — Être corrigé intelligemment

En tant qu’utilisateur, je veux écrire ma réponse afin que l’IA m’indique si elle est correcte, même si elle n’est pas formulée exactement comme attendu.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Réponse utilisateur | Réponse libre donnée par l’utilisateur à une question ou évaluation. |
| Correction IA | Analyse pédagogique d’une réponse par l’intelligence artificielle. |
| Point correct | Élément valide identifié dans la réponse utilisateur. |
| Manque | Élément attendu mais absent de la réponse utilisateur. |
| Erreur | Élément incorrect ou contradictoire dans la réponse utilisateur. |
| Meilleure réponse | Proposition de réponse améliorée fournie par l’IA. |

**Critères d’acceptation**

- L’IA évalue le sens de la réponse.
- L’IA indique les points corrects.
- L’IA indique les manques ou erreurs.
- L’IA propose une meilleure réponse.
- Le résultat peut influencer le score de maîtrise.

---

# Épique 6 — Évaluation intelligente

## Objectif

Mesurer la compréhension réelle de l’utilisateur à travers plusieurs formes d’évaluation.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E6-F1 | Générer des QCM | P0 | À réaliser | S3 |
| E6-F2 | Générer des questions vrai/faux | P0 | À réaliser | S3 |
| E6-F3 | Générer des réponses courtes | P0 | À réaliser | S3 |
| E6-F4 | Générer des questions ouvertes | P0 | À réaliser | S3 |
| E6-F5 | Corriger les réponses ouvertes avec IA | P0 | À réaliser | S3 |
| E6-F6 | Générer des cas pratiques | P1 | À découper | S3 |
| E6-F7 | Générer des exercices | P1 | À cadrer | S3 |
| E6-F8 | Évaluer une réponse orale | P2 | Extension | S3 |
| E6-F9 | Évaluer une image ou un schéma | P2 | Extension | S1 + S3 |
| E6-F10 | Créer un boss de chapitre | P1 | À cadrer | S3 |

> Le boss de chapitre se répartit sur trois épiques : E6 définit l’évaluation (questions, mécanique). E10 statue la validation pédagogique du chapitre (score atteint → « chapitre validé »). E14 attribue les récompenses (XP, badge, animation, cosmétique).

## User stories

### E6-US1 — Lancer une évaluation rapide

En tant qu’utilisateur, je veux lancer une évaluation rapide afin de vérifier si j’ai compris un chapitre.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Évaluation rapide | Session courte de questions pour vérifier la compréhension d’un contenu. |
| Question | Élément d’évaluation posé à l’utilisateur. |
| Résultat par notion | Score ou retour associé à chaque notion évaluée. |
| Notion principale | Notion centrale d’un chapitre. |
| Session d’évaluation | Ensemble cohérent de questions et réponses dans un temps donné. |

**Critères d’acceptation**

- L’utilisateur peut choisir le chapitre à évaluer.
- Le système génère plusieurs questions.
- Les questions couvrent les notions principales.
- Le système affiche un résultat par notion.

### E6-US2 — Répondre à une question ouverte

En tant qu’utilisateur, je veux répondre librement à une question afin d’être évalué sur ma compréhension réelle.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Question ouverte | Question permettant une réponse libre et non limitée à un choix prédéfini. |
| Réponse libre | Réponse formulée avec les mots de l’utilisateur. |
| Exactitude | Critère évaluant si la réponse est correcte. |
| Complétude | Critère évaluant si la réponse couvre les éléments attendus. |
| Clarté | Critère évaluant si la réponse est compréhensible. |
| Profondeur | Critère évaluant le niveau réel de compréhension. |
| Retour pédagogique | Feedback expliquant les forces, manques et pistes d’amélioration. |

**Critères d’acceptation**

- L’utilisateur peut saisir une réponse libre.
- L’IA analyse exactitude, complétude, clarté et profondeur.
- L’IA fournit un retour pédagogique.
- Le score de maîtrise est mis à jour.

---

# Épique 7 — Révision espacée et mémoire durable

## Objectif

Aider l’utilisateur à ne pas oublier les notions importantes.

## Frontières avec d’autres épiques

- **E7 vs E10** : E10 calcule et historise le score, le niveau et l’état de maîtrise. E7 consomme ces données pour identifier les notions à revoir et planifier les révisions. E7 ne calcule pas la maîtrise.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E7-F1 | Générer un planning de révision | P0 | À réaliser | Aucun |
| E7-F2 | Identifier les notions à revoir | P0 | À réaliser | Aucun |
| E7-F3 | Générer des flashcards | P1 | À cadrer | S3 |
| E7-F4 | Générer des questions ouvertes de révision | P0 | À réaliser | S3 |
| E7-F5 | Historiser les réponses | P0 | À réaliser | Aucun |
| E7-F6 | Utiliser l’évolution de maîtrise (E10) pour recalculer les révisions | P0 | À réaliser | Aucun |
| E7-F7 | Mode avant examen | P1 | À cadrer | S3 optionnel |
| E7-F8 | Mode entretien long terme | P1 | À cadrer | S3 optionnel |
| E7-F9 | Révision orale | P2 | Extension | S3 + S5 |
| E7-F10 | Détection d’oubli | P1 | À découper | Aucun |

## User stories

### E7-US1 — Voir quoi réviser aujourd’hui

En tant qu’utilisateur, je veux voir les notions à réviser aujourd’hui afin de maintenir ma mémoire dans le temps.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Révision du jour | Ensemble des notions recommandées à réviser aujourd’hui. |
| Notion à revoir | Notion dont la maîtrise doit être entretenue ou renforcée. |
| Priorité de révision | Importance donnée à une notion dans la session de révision. |
| Raison de révision | Explication indiquant pourquoi une notion doit être revue. |
| Session de révision | Moment dédié à la consolidation de connaissances. |

**Critères d’acceptation**

- Le système affiche une liste de notions à revoir.
- Les notions sont classées par priorité.
- Le système explique pourquoi une notion doit être revue.
- L’utilisateur peut lancer une session de révision.

### E7-US2 — Réviser une notion fragile

En tant qu’utilisateur, je veux réviser une notion fragile afin d’améliorer mon niveau de maîtrise.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Notion fragile | Notion dont le niveau de maîtrise est faible, instable ou en baisse. |
| Historique de maîtrise | Évolution des résultats et niveaux associés à une notion. |
| Question adaptée | Question ajustée au niveau et aux difficultés de l’utilisateur. |
| Prochaine révision | Date ou moment recommandé pour revoir une notion. |
| Recalcul de révision | Mise à jour de la prochaine date de révision selon le résultat obtenu. |

**Critères d’acceptation**

- La notion affiche son historique.
- Le système propose des questions adaptées.
- Le résultat de la révision met à jour le score.
- La prochaine date de révision est recalculée.

---

# Épique 8 — Auto-enrichissement IA

## Objectif

Maintenir les cours vivants, récents et enrichis avec de nouvelles informations pertinentes, notamment lorsqu’un contenu généré depuis des sources existantes doit être approfondi ou vérifié.

## Description

L’IA peut rechercher régulièrement de nouvelles informations ou lancer une recherche ciblée pour approfondir un cours généré depuis une ou plusieurs sources. Elle doit filtrer, qualifier, comparer avec l’existant et proposer ou intégrer des ajouts traçables. Elle peut aussi ajouter des tags aux contenus enrichis pour faciliter leur classement et leur recherche. L’utilisateur doit pouvoir voir ce qui est nouveau, ce qui est à valider et ce qui est à réviser.

L’utilisateur peut aussi demander explicitement un ajout à l’IA à partir de quelques mots, d’une notion, d’un titre ou d’une phrase courte. Dans ce cas, l’IA doit d’abord vérifier si l’information existe déjà, puis éventuellement cadrer la demande avec l’utilisateur avant de rechercher, classer et proposer une intégration en mode validation manuelle.

## Frontières avec d’autres épiques

- **Analyse et contextualisation** : S2 analyse les informations trouvées de manière agnostique. S3 les contextualise avec les cours et notions existants pour décider si une information est nouvelle, déjà étudiée, à remplacer ou à annoter.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E8-F1 | Lancer un enrichissement manuel | P1 | À cadrer | S4 |
| E8-F2 | Demander un ajout à l’IA | P1 | À cadrer | S4 + S2 + S3 |
| E8-F3 | Programmer un enrichissement régulier | P2 | Extension | S4 |
| E8-F4 | Rechercher des informations par domaine | P2 | Extension | S4 |
| E8-F5 | Contextualiser avec les connaissances existantes | P1 | À découper | S3 |
| E8-F6 | Détecter les informations déjà étudiées | P1 | À découper | S3 |
| E8-F7 | Juger la pertinence d’un ajout | P1 | À cadrer | S4 |
| E8-F8 | Créer une proposition d’ajout | P1 | À cadrer | S4 + S2 + S3 |
| E8-F9 | Gérer les statuts d’ajout | P1 | À cadrer | Aucun |
| E8-F10 | Marquer un ajout comme “nouveau à réviser” | P1 | À cadrer | Aucun |
| E8-F11 | Générer des questions liées aux ajouts | P1 | À cadrer | S3 |
| E8-F12 | Traçabilité des sources d’enrichissement | P1 | À cadrer | S4 |
| E8-F13 | Cadrer une demande d’ajout avant recherche | P1 | À cadrer | S4 |
| E8-F14 | Ajouter des tags aux contenus enrichis | P1 | À cadrer | S2 + S3 optionnel |
| E8-F15 | Approfondir un cours par recherche ciblée | P1 | À cadrer | S4 |

## Décisions IA possibles

| Décision | Description |
|---|---|
| À ajouter | Information nouvelle, utile et pertinente pouvant être proposée ou intégrée selon la configuration d’enrichissement |
| À ignorer | Information faible, hors sujet ou peu fiable |
| Déjà étudié | Information déjà connue ou déjà présente |
| À remplacer | Information existante devenue obsolète |
| À annoter | Information qui ajoute une nuance |
| Approfondissement | Information utile mais trop avancée pour le niveau actuel |

## User stories


### E8-US1 — Proposer un enrichissement

En tant qu’utilisateur, je veux que l’IA me propose des ajouts pertinents afin de garder mes cours à jour.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Enrichissement IA | Processus par lequel l’IA propose ou intègre des informations pour améliorer ou compléter un contenu. |
| Recherche d’approfondissement | Recherche ciblée lancée pour compléter un cours, une section ou une notion à partir de sources externes ou de connaissances IA traçables. |
| Ajout pertinent | Nouvelle information jugée utile pour un cours ou une notion. |
| Cours mis à jour | Cours enrichi avec des informations récentes, fiables et utiles. |
| Proposition d’ajout | Ajout suggéré par l’IA lorsque le mode validation manuelle est activé. |
| Ajout automatique | Ajout intégré directement par l’IA lorsque le mode enrichissement automatique est activé, puis signalé à l’utilisateur. |
| Tag d’enrichissement | Tag contextualisé ajouté par l’IA à un contenu enrichi pour faciliter son classement, son filtrage ou sa recherche sans fusionner des homonymes. |
| Mode validation manuelle | Configuration dans laquelle l’IA propose un ajout avant intégration et l’utilisateur décide de le valider ou non. |
| Mode enrichissement automatique | Configuration dans laquelle l’IA peut intégrer directement certains ajouts, puis notifier l’utilisateur. Les ajouts restent identifiables, masquables, modifiables et supprimables. |
| Validation d’ajout | Décision utilisateur d’accepter une proposition d’ajout en mode validation manuelle. |
| Rejet d’ajout | Décision utilisateur de refuser une proposition d’ajout en mode validation manuelle. |
| Masquage d’ajout | Action permettant à l’utilisateur de cacher un ajout IA sans le supprimer définitivement. |
| Suppression d’ajout | Action permettant à l’utilisateur de supprimer un ajout intégré automatiquement ou validé précédemment. |

**Critères d’acceptation**

- L’IA analyse le cours existant.
- L’IA recherche ou identifie une nouvelle information.
- L’IA peut lancer une recherche d’approfondissement pour compléter un cours généré depuis une ou plusieurs sources.
- L’IA explique pourquoi l’ajout est pertinent.
- L’IA distingue une information issue d’une source externe, d’une recherche web ou d’une connaissance générée par l’IA.
- L’utilisateur peut choisir un mode validation manuelle ou un mode enrichissement automatique.
- En mode validation manuelle, l’IA crée une proposition d’ajout que l’utilisateur peut valider, modifier ou rejeter avant intégration.
- En mode enrichissement automatique, l’IA peut intégrer directement certains ajouts pertinents puis notifier l’utilisateur.
- Les ajouts automatiques restent identifiables comme ajouts IA.
- L’utilisateur peut consulter, masquer, modifier ou supprimer un ajout automatique après son intégration.
- L’IA peut ajouter des tags aux contenus enrichis.
- Quand l’IA ajoute un tag d’enrichissement, elle respecte le modèle de tags défini par E1 : elle cherche les tags existants, réutilise un tag si le sens correspond, crée un tag contextualisé si nécessaire, ou propose une fusion si une fusion semble possible mais incertaine.
- En mode validation manuelle, l’IA ne fusionne pas deux tags existants sans confirmation utilisateur.
- En mode enrichissement automatique, l’IA peut fusionner automatiquement deux tags existants uniquement si l’équivalence de sens est très fiable.
- Toute fusion automatique de tags est tracée, notifiée à l’utilisateur et réversible.
- L’utilisateur peut retirer un tag ajouté par l’IA sans supprimer le contenu associé.

### E8-US2 — Demander un ajout à l’IA

En tant qu’utilisateur, je veux demander à l’IA d’ajouter une information à un cours à partir de quelques mots, d’une notion ou d’un titre afin d’enrichir manuellement un contenu sans devoir structurer moi-même la recherche.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Demande d’ajout | Demande formulée par l’utilisateur pour enrichir un cours avec une information, une notion ou un sujet précis. |
| Intention d’ajout | Idée exprimée par l’utilisateur sous forme de mots-clés, titre, phrase courte ou notion. |
| Cadrage de recherche | Échange permettant à l’IA de préciser la demande avant de lancer une recherche ou de proposer un ajout. |
| Vérification d’existence | Contrôle permettant de savoir si l’information demandée existe déjà dans le cours ou la base de connaissances. |
| Recherche ciblée | Recherche lancée par l’IA après cadrage de la demande utilisateur. |
| Proposition d’intégration | Proposition indiquant où et comment l’information pourrait être ajoutée dans le cours ou l’arbre de progression. |

**Règles de structure**

- Une demande d’ajout est déclenchée explicitement par l’utilisateur.
- Une demande d’ajout fonctionne en mode validation manuelle.
- L’IA doit vérifier si l’information existe déjà dans le cours ou la base de connaissances avant de proposer un ajout.
- L’IA peut poser des questions de cadrage à l’utilisateur avant de lancer une recherche.
- L’IA ne doit pas lancer une recherche large si la demande est trop vague.
- L’IA doit proposer un emplacement d’intégration dans le cours, une section, une notion ou l’arbre de progression.
- L’utilisateur garde la décision finale avant intégration.

**Critères d’acceptation**

- L’utilisateur peut demander un ajout à partir de quelques mots, d’un titre, d’une phrase courte ou d’une notion.
- L’IA vérifie si l’information demandée est déjà présente dans le cours ou la base de connaissances.
- Si l’information existe déjà, l’IA indique où elle se trouve et peut proposer de la renforcer plutôt que de créer un doublon.
- Si la demande est trop vague, l’IA peut poser une ou plusieurs questions de cadrage.
- Après cadrage, l’IA peut rechercher ou identifier les informations pertinentes.
- L’IA classe les informations trouvées et propose où les intégrer.
- L’IA crée une proposition d’ajout en mode validation manuelle.
- L’utilisateur peut valider, modifier ou rejeter la proposition avant intégration.

### E8-US3 — Détecter le déjà étudié

En tant qu’utilisateur, je veux que l’IA évite de me proposer ce que j’ai déjà étudié afin de réduire le bruit.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Déjà étudié | Information que l’utilisateur a déjà apprise, consultée ou révisée. |
| Redondance | Similarité forte entre une information proposée et une connaissance existante. |
| Bruit | Proposition peu utile qui surcharge l’apprentissage. |
| Comparaison sémantique | Analyse du sens pour comparer deux informations. |
| Forcer l’ajout | Action d’ajouter une information malgré une détection de redondance. |

**Critères d’acceptation**

- L’IA compare l’information proposée avec les notions existantes.
- L’IA indique si l’information est redondante.
- Le système peut classer l’information comme déjà étudiée.
- L’utilisateur peut forcer l’ajout si nécessaire.

### E8-US4 — Réviser les nouveautés

En tant qu’utilisateur, je veux voir les nouvelles connaissances ajoutées afin de les apprendre progressivement.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Nouveauté | Connaissance récemment ajoutée au système. |
| Nouvelle connaissance | Notion ou information ajoutée après la création initiale du cours. |
| À réviser | Statut indiquant qu’un contenu doit être étudié ou consolidé. |
| Section nouveautés | Espace listant les connaissances récemment ajoutées. |
| Score initial | Niveau de maîtrise attribué au départ à une nouvelle connaissance. |

**Critères d’acceptation**

- Les ajouts validés sont marqués comme nouveaux.
- Les nouvelles notions apparaissent dans une section dédiée.
- Le système génère des questions de révision.
- Le score de maîtrise démarre au niveau approprié.

---

# Épique 9 — Annotations critiques

## Objectif

Permettre au système de signaler les informations anciennes, discutables, contextuelles ou obsolètes.

E9 intervient notamment après une génération ou un enrichissement IA lorsqu’une information issue d’une source importée, d’une recherche web ou d’une connaissance générée par l’IA peut être dépassée, contradictoire ou à nuancer.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E9-F1 | Détecter une pratique ancienne | P1 | À cadrer | S4 |
| E9-F2 | Détecter une information potentiellement obsolète | P1 | À cadrer | S4 |
| E9-F3 | Proposer une annotation critique | P1 | À cadrer | S4 |
| E9-F4 | Comparer ancienne approche et approche moderne | P1 | À cadrer | S4 |
| E9-F5 | Gérer le statut d’une annotation | P1 | À cadrer | Aucun |
| E9-F6 | Afficher les annotations dans le cours | P1 | À cadrer | Aucun |
| E9-F7 | Transformer une annotation en question de révision | P2 | Extension | S3 |

## User stories

### E9-US1 — Signaler une pratique ancienne

En tant qu’utilisateur, je veux que l’IA signale les pratiques anciennes afin d’éviter d’apprendre des informations dépassées.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Pratique ancienne | Approche encore compréhensible mais moins recommandée aujourd’hui. |
| Information dépassée | Information devenue obsolète, incomplète ou moins pertinente. |
| Annotation critique | Note ajoutée pour contextualiser, nuancer ou corriger une information. |
| Alternative moderne | Approche actuelle proposée en remplacement ou complément. |
| Passage concerné | Extrait précis d’une source, d’un cours, d’un résultat de recherche ou d’une connaissance générée par l’IA visé par l’annotation. |

**Critères d’acceptation**

- L’IA identifie le passage concerné.
- L’IA explique pourquoi la pratique est ancienne.
- L’IA propose une alternative moderne.
- L’annotation indique si elle concerne une source importée, une recherche web ou une connaissance générée par l’IA.
- L’utilisateur peut valider ou ignorer l’annotation.

### E9-US2 — Conserver une trace critique

En tant qu’utilisateur, je veux garder une trace des annotations afin de comprendre l’évolution d’une notion dans le temps.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Trace critique | Historique des remarques critiques associées à une notion ou source. |
| Annotation | Note associée à un contenu pour ajouter une précision, nuance ou correction. |
| Statut d’annotation | État d’une annotation : proposée, validée, ignorée ou archivée. |
| Type d’annotation | Catégorie d’annotation, comme obsolescence, contradiction ou nuance. |
| Évolution d’une notion | Changement de compréhension, recommandation ou pertinence dans le temps. |

**Critères d’acceptation**

- Chaque annotation est liée à une source.
- Chaque annotation a un statut.
- Chaque annotation peut être consultée depuis la notion.
- L’utilisateur peut filtrer les annotations par type.

---

# Épique 10 — Maîtrise et progression

## Objectif

Définir et exposer le moteur de maîtrise du produit : score, niveau, pourcentage, état de maîtrise et statut de validation. Cette épique est le moteur transverse utilisé par E5 (correction), E6 (évaluation), E7 (révision), E12 (graphe) et E14 (gamification).

## Description

E10 modélise comment une notion ou un chapitre passe de « non commencé » à « maîtrisé », comment ce score est calculé, mis à jour et affiché. Le score est calculé par rapport au niveau cible actuel du cours ou de l’objectif d’apprentissage, par exemple débutant, intermédiaire, avancé ou expert. La gamification, les récompenses, les thèmes et la carte interactive sont gérés séparément par l’épique 14.

## Frontières avec d’autres épiques

- **E10 vs E14** : E10 = moteur de maîtrise (mesure pédagogique). E14 = gamification et personnalisation (habillage, récompenses, thèmes).
- **Boss de chapitre (E6 vs E10)** : E6 définit le boss comme évaluation. E10 met à jour le score et le statut « chapitre validé » à la suite du boss. Les XP, badges et récompenses associés sont gérés par E14.
- **Arbre (E1) vs Carte (E14)** : E10 fournit les valeurs (score, état) que E1 affiche dans l’arbre et que E14 habille dans la carte gamifiée.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E10-F1 | Calculer un score de maîtrise par notion | P0 | À découper | Aucun |
| E10-F2 | Afficher un score de maîtrise | P0 | À réaliser | Aucun |
| E10-F3 | Afficher un niveau par notion | P0 | À réaliser | Aucun |
| E10-F4 | Afficher un pourcentage de maîtrise | P0 | À réaliser | Aucun |
| E10-F5 | Gérer l’état de maîtrise (non commencé, découverte, fragile, en progression, maîtrisé, avancé) | P0 | À découper | Aucun |
| E10-F6 | Distinguer lu, compris, appliqué, maîtrisé | P0 | À cadrer | Aucun |
| E10-F7 | Agréger une progression par chapitre, cours et domaine | P0 | À réaliser | Aucun |
| E10-F8 | Identifier les notions fragiles | P0 | À réaliser | Aucun |
| E10-F9 | Statuer un chapitre validé après seuil | P1 | À cadrer | Aucun |
| E10-F10 | Historiser l’évolution du score | P0 | À réaliser | Aucun |

## User stories

### E10-US1 — Voir mon niveau de maîtrise

En tant qu’utilisateur, je veux voir mon niveau de maîtrise afin de savoir où j’en suis réellement.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Niveau cible | Niveau de profondeur attendu pour un cours, une notion ou un objectif d’apprentissage : débutant, intermédiaire, avancé ou expert. |
| Niveau de maîtrise | Niveau qualitatif indiquant l’état d’apprentissage d’une notion par rapport au niveau cible actuel. |
| Score de maîtrise | Valeur calculée représentant la maîtrise d’un contenu par rapport au niveau cible actuel. |
| Pourcentage de maîtrise | Représentation chiffrée indiquant à quel point l’utilisateur maîtrise un contenu par rapport au niveau cible actuel. |
| État de maîtrise | Statut qualitatif lié au pourcentage de maîtrise et au contexte d’apprentissage. Il peut être représenté visuellement par une couleur ou un indicateur graphique. |
| Lu | État indiquant qu’un contenu a été consulté. |
| Compris | État indiquant qu’un contenu peut être expliqué simplement. |
| Appliqué | État indiquant qu’une notion peut être utilisée dans un exercice ou cas concret. |
| Maîtrisé | État indiquant qu’une notion est solide dans plusieurs contextes. |

**Critères d’acceptation**

- Chaque notion a un seul score de maîtrise actif pour le niveau cible actuel.
- Chaque notion affiche un niveau.
- Chaque notion affiche un pourcentage.
- Le niveau cible utilisé pour interpréter le score est connu du système.
- Les couleurs représentent visuellement l’état de maîtrise.
- Le système distingue lu, compris, appliqué et maîtrisé.

### E10-US2 — Valider un chapitre via un boss

En tant qu’utilisateur, je veux qu’un chapitre passe au statut « validé » lorsque je réussis son boss afin de matérialiser ma maîtrise.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Boss de chapitre | Évaluation finale et plus exigeante d’un chapitre, définie dans l’épique 6. |
| Chapitre validé | Statut indiquant qu’un chapitre est considéré comme maîtrisé. |
| Score suffisant | Seuil minimal permettant de valider un chapitre. |
| Forces | Notions ou compétences bien maîtrisées. |
| Faiblesses | Notions ou compétences à revoir. |

**Critères d’acceptation**

- À l’issue d’un boss, le système met à jour le score de maîtrise des notions concernées.
- Si le score atteint le seuil, le chapitre passe au statut « chapitre validé ».
- Le résultat indique les forces et les faiblesses.
- Les éventuelles récompenses (XP, badge) sont gérées par l’épique 14.

---

# Épique 11 — Mode livre

## Objectif

Permettre d’étudier un livre ou document long comme un parcours d’apprentissage complet, tout en reliant ce livre à la base de connaissances existante.

Le livre n’est pas un niveau hiérarchique placé entre le domaine, le cours, le module ou le chapitre. C’est une source longue pouvant générer un parcours d’étude dédié et pouvant alimenter les notions déjà présentes dans la base de connaissances.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E11-F1 | Préparer un livre importé pour l’étude (l’import lui-même est géré par E2) | P1 | À cadrer | S1 + S2 + S3 |
| E11-F2 | Détecter la structure du livre | P1 | À cadrer | S1 |
| E11-F3 | Créer un parcours basé sur le livre | P1 | À découper | S3 |
| E11-F4 | Générer un résumé par chapitre | P1 | À cadrer | S2 |
| E11-F5 | Générer des questions par chapitre | P1 | À cadrer | S3 |
| E11-F6 | Extraire les notions du livre | P1 | À cadrer | S2 |
| E11-F7 | Intégrer certaines notions dans la base de connaissances | P1 | À cadrer | Aucun |
| E11-F8 | Ajouter des annotations critiques sur le livre | P1 | À cadrer | S4 |
| E11-F9 | Suivre la progression de lecture | P1 | À cadrer | Aucun |
| E11-F10 | Proposer un mode lecture complète du livre | P1 | À cadrer | Aucun |
| E11-F11 | Proposer un mode apprentissage ciblé du livre | P1 | À cadrer | S3 |
| E11-F12 | Identifier les notions déjà maîtrisées dans un livre | P1 | À cadrer | S3 |
| E11-F13 | Identifier les notions inconnues ou fragiles dans un livre | P1 | À cadrer | S3 |

## User stories

### E11-US1 — Étudier un livre comme parcours

En tant qu’utilisateur, je veux transformer un livre en parcours afin de l’étudier progressivement, soit en lecture complète, soit en apprentissage ciblé sur les notions que je ne connais pas ou que je ne maîtrise pas encore bien.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Livre | Source longue pouvant être étudiée comme parcours dédié et reliée à la base de connaissances. |
| Parcours livre | Parcours d’apprentissage généré à partir d’un livre. |
| Mode lecture complète | Mode permettant d’étudier le livre dans son ordre et sa structure d’origine. |
| Mode apprentissage ciblé | Mode permettant d’étudier uniquement les notions inconnues, fragiles ou insuffisamment maîtrisées dans le livre. |
| Structure du livre | Organisation détectée ou déclarée d’un livre. |
| Chapitre étudiable | Chapitre pouvant être résumé, questionné, évalué et révisé. |
| Notion déjà maîtrisée | Notion présente dans le livre mais déjà suffisamment maîtrisée par l’utilisateur. |
| Notion inconnue | Notion présente dans le livre mais absente de la base de connaissances ou jamais étudiée par l’utilisateur. |
| Notion fragile | Notion présente dans le livre dont le niveau de maîtrise est insuffisant ou instable. |
| Progression de lecture | Avancement de l’utilisateur dans le mode lecture complète du livre. |
| Progression ciblée | Avancement de l’utilisateur dans le mode apprentissage ciblé du livre. |

**Positionnement dans la structure**

- Un livre est une source longue, pas un niveau hiérarchique de la structure principale.
- Un livre peut générer un parcours livre dédié.
- Les notions extraites d’un livre peuvent être reliées à des notions existantes dans la base de connaissances.
- Les notions nouvelles ou fragiles peuvent être ajoutées ou renforcées dans la base de connaissances.

**Critères d’acceptation**

- Le système détecte la structure du livre.
- Le système peut proposer un parcours livre dédié.
- L’utilisateur peut choisir entre le mode lecture complète et le mode apprentissage ciblé.
- En mode lecture complète, l’utilisateur peut étudier le livre dans son ordre d’origine.
- En mode apprentissage ciblé, le système met en avant les notions inconnues, fragiles ou insuffisamment maîtrisées.
- Le système peut masquer, réduire ou signaler comme déjà maîtrisées les notions que l’utilisateur connaît suffisamment.
- Chaque chapitre peut être étudié séparément.
- L’utilisateur peut suivre sa progression de lecture et sa progression ciblée.

### E11-US2 — Intégrer une notion du livre

En tant qu’utilisateur, je veux intégrer une notion intéressante d’un livre dans ma base de connaissances afin de l’utiliser en dehors du livre.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Notion du livre | Notion extraite d’un livre. |
| Base de connaissances | Ensemble global des connaissances de l’utilisateur, indépendamment d’une source précise. |
| Intégration de notion | Action d’ajouter une notion issue d’une source dans la base de connaissances. |
| Lien source | Relation conservée entre une notion et son livre d’origine. |
| Révision indépendante | Révision d’une notion en dehors du contexte de lecture du livre. |

**Critères d’acceptation**

- L’IA propose les notions importantes.
- L’utilisateur peut choisir les notions à intégrer dans sa base de connaissances.
- La notion conserve son lien vers le livre source.
- La notion peut être révisée comme les autres.

---

# Épique 12 — Knowledge Graph et cartographie avancée

## Objectif

Construire une représentation relationnelle des connaissances pour visualiser les liens, prérequis, dépendances et trous de compréhension.

## Frontières avec d’autres épiques

- **E1 vs E12** : E1 couvre les relations simples entre notions et un affichage de base. E12 couvre l’exploitation avancée du graphe : relations typées, prérequis, trous de connaissance, parcours recommandés.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E12-F1 | Créer des nœuds de connaissance | P1 | À découper | Aucun |
| E12-F2 | Créer des relations typées entre notions | P1 | À découper | Aucun |
| E12-F3 | Afficher un graphe visuel | P2 | Extension | Aucun |
| E12-F4 | Afficher les prérequis d’une notion | P1 | À cadrer | Aucun |
| E12-F5 | Détecter les trous de connaissance | P2 | Extension | Aucun |
| E12-F6 | Proposer un parcours selon les prérequis | P2 | Extension | Aucun |
| E12-F7 | Afficher les relations avec les sources | P1 | À cadrer | Aucun |
| E12-F8 | Afficher les relations avec les évaluations | P1 | À cadrer | Aucun |

## User stories

### E12-US1 — Voir les prérequis

En tant qu’utilisateur, je veux voir les prérequis d’une notion afin de comprendre ce que je dois apprendre avant.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Prérequis | Notion à connaître avant d’étudier une autre notion. |
| Notion dépendante | Notion qui nécessite un ou plusieurs prérequis. |
| Prérequis fragile | Prérequis dont le niveau de maîtrise est insuffisant. |
| Recommandation de révision | Suggestion de revoir une notion avant de continuer. |
| Navigation de prérequis | Passage d’une notion vers ses prérequis. |

**Critères d’acceptation**

- La notion affiche ses prérequis.
- Le système indique le niveau de maîtrise de chaque prérequis.
- L’utilisateur peut naviguer vers un prérequis.
- Le système peut recommander de revoir un prérequis fragile.

### E12-US2 — Voir un graphe de connaissance avec relations typées

En tant qu’utilisateur, je veux voir les connaissances sous forme de graphe avec des relations typées afin de comprendre la nature des liens entre les concepts (prérequis, dépendance, contradiction, approfondissement, source).

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Graphe de connaissance | Représentation visuelle des notions et relations sous forme de réseau. |
| Concept | Idée ou notion représentable dans le graphe. |
| Relation typée | Lien catégorisé entre deux notions. |
| Prérequis | Notion à connaître avant d’étudier une autre notion. |
| Dépendance | Relation indiquant qu’une notion s’appuie sur une autre. |
| Contradiction | Relation indiquant une opposition ou tension entre deux informations. |
| Approfondissement | Relation indiquant qu’une notion en développe une autre. |
| Source associée | Origine justifiant une relation : document, livre, ressource externe ou connaissance générée par l’IA. |
| Nœud | Élément du graphe représentant une notion ou un concept. |

**Critères d’acceptation**

- Les notions sont affichées comme des nœuds.
- Les liens sont typés (prérequis, dépendance, contradiction, approfondissement, source).
- Les types de liens sont visuellement reconnaissables.
- Le niveau de maîtrise est visible (issu de E10).
- Les sources associées aux relations sont consultables.
- Une relation justifiée par une connaissance générée par l’IA indique clairement cette origine IA.

---

# Épique 13 — Paramétrage SaaS et expérience utilisateur

## Objectif

Préparer le produit comme un SaaS propre, même si la première version est utilisée par un seul utilisateur.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E13-F1 | Onboarding utilisateur | P1 | À cadrer | Aucun |
| E13-F2 | Création d’un workspace personnel | P0 | À réaliser | Aucun |
| E13-F3 | Paramètres de préférences d’apprentissage | P1 | À cadrer | Aucun |
| E13-F4 | Choix du niveau de départ | P0 | À réaliser | Aucun |
| E13-F5 | Choix des objectifs d’apprentissage | P1 | À cadrer | Aucun |
| E13-F6 | Tableau de bord personnel | P0 | À réaliser | Aucun |
| E13-F7 | Historique d’activité | P1 | À cadrer | Aucun |
| E13-F8 | Préparation multi-utilisateur | P2 | Extension | Aucun |
| E13-F9 | Préparation abonnement / plan SaaS | P3 | Extension | Aucun |

## User stories

### E13-US1 — Configurer mon objectif

En tant qu’utilisateur, je veux indiquer mon objectif d’apprentissage afin que le système adapte les cours et révisions.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Objectif d’apprentissage | But déclaré par l’utilisateur pour orienter son apprentissage. |
| Recommandation adaptée | Suggestion personnalisée selon l’objectif utilisateur. |
| Préférences d’apprentissage | Paramètres indiquant la manière préférée d’apprendre. |
| Tableau de bord | Vue synthétique de l’activité, des révisions et de la progression. |
| Adaptation | Ajustement du contenu ou des recommandations selon le contexte utilisateur. |

**Critères d’acceptation**

- L’utilisateur peut choisir un objectif.
- Le système adapte les recommandations.
- L’objectif peut être modifié.
- L’objectif est visible dans le tableau de bord.

### E13-US2 — Voir mon tableau de bord

En tant qu’utilisateur, je veux voir un tableau de bord afin de savoir quoi apprendre, quoi réviser et où je progresse.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Tableau de bord | Vue d’accueil synthétique de l’apprentissage utilisateur. |
| Cours récent | Cours consulté ou modifié récemment. |
| Révision du jour | Liste des notions à revoir aujourd’hui. |
| Notion fragile | Notion dont le niveau de maîtrise est faible ou en baisse. |
| Progression globale | Vue d’ensemble de l’avancement de l’utilisateur. |

**Critères d’acceptation**

- Le tableau de bord affiche les cours récents.
- Le tableau de bord affiche les révisions du jour.
- Le tableau de bord affiche les notions fragiles.
- Le tableau de bord affiche la progression globale.

---

# Épique 14 — Gamification et personnalisation

## Objectif

Rendre l’apprentissage motivant et personnalisable sans tomber dans une gamification superficielle. Cette épique habille la maîtrise pédagogique (E10) avec des récompenses, des thèmes, une carte interactive, une monnaie interne et une boutique de décoration.

La gamification doit pouvoir être habillée par différents thèmes visuels et narratifs : médiéval, futuriste, militaire, aventure, exploration, etc. Ces thèmes ne changent pas la logique pédagogique de fond, mais modifient la manière de représenter la progression, les grades, les cartes, les défis et les récompenses.

## Frontières avec d’autres épiques

- **E10 vs E14** : E10 fournit le moteur de maîtrise (score, niveau, état, validation). E14 le récompense et le met en scène.
- **Boss de chapitre (E6, E10, E14)** : E6 définit le boss. E10 met à jour le score et le statut « chapitre validé ». E14 attribue XP, badge ou récompense thématique.
- **Arbre (E1) vs Carte (E14)** : la carte interactive de E14 est une visualisation gamifiée de l’arbre pédagogique de E1.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E14-F1 | Ajouter des XP | P1 | À cadrer | Aucun |
| E14-F2 | Ajouter des badges | P2 | Extension | Aucun |
| E14-F3 | Ajouter des quêtes quotidiennes | P2 | Extension | Aucun |
| E14-F4 | Récompenser la validation d’un boss de chapitre | P1 | À cadrer | Aucun |
| E14-F5 | Ajouter un streak souple | P2 | Extension | Aucun |
| E14-F6 | Ajouter un mode survie mémoire | P3 | Extension | Aucun |
| E14-F7 | Choisir un thème de gamification | P2 | Extension | Aucun |
| E14-F8 | Adapter les grades et récompenses au thème choisi | P2 | Extension | Aucun |
| E14-F9 | Cadrer des épiques dédiées par thème | P3 | Extension | Aucun |
| E14-F10 | Afficher une carte de progression interactive | P2 | Extension | Aucun |
| E14-F11 | Gagner des pièces pendant l’apprentissage | P2 | Extension | Aucun |
| E14-F12 | Dépenser des pièces dans une boutique de décoration | P2 | Extension | Aucun |
| E14-F13 | Personnaliser un espace avec des éléments de décoration | P2 | Extension | Aucun |

## User stories

### E14-US1 — Choisir un thème de gamification

En tant qu’utilisateur, je veux choisir un thème de gamification afin de personnaliser l’univers visuel et narratif de ma progression d’apprentissage.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Thème de gamification | Habillage visuel et narratif appliqué à la progression, aux grades, aux cartes, aux défis et aux récompenses. |
| Thème médiéval | Thème inspiré d’un univers médiéval avec grades, chevaliers, royaumes, quêtes ou autres représentations adaptées. |
| Thème futuriste | Thème inspiré d’un univers technologique, spatial ou cybernétique. |
| Thème militaire | Thème inspiré d’un univers de grades, missions, bases, unités et campagnes. |
| Grade | Niveau symbolique associé à la progression de l’utilisateur dans un thème donné. |
| Récompense thématique | Élément de récompense dont la représentation dépend du thème choisi. |

**Règles de structure**

- Le thème de gamification ne change pas la structure pédagogique réelle : domaine, cours, module, chapitre, section et notion restent les références principales.
- Le thème modifie la représentation visuelle, les noms de grades, les récompenses et certains éléments narratifs.
- Chaque thème pourra être cadré plus tard dans une épique dédiée.
- L’utilisateur doit pouvoir comprendre sa progression même si le thème est désactivé ou changé.

**Critères d’acceptation**

- L’utilisateur peut choisir un thème de gamification.
- Le système peut adapter les grades, récompenses et représentations visuelles au thème choisi.
- Le changement de thème ne modifie pas les données pédagogiques de l’utilisateur.
- Le système peut proposer un thème par défaut.
- Les thèmes peuvent être cadrés et enrichis progressivement.

### E14-US2 — Explorer une carte de progression interactive

En tant qu’utilisateur, je veux explorer une carte de progression interactive afin de visualiser mes domaines, cours, chapitres ou notions sous forme d’univers navigable et accéder rapidement à l’apprentissage, aux tests ou aux révisions.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Carte de progression | Représentation visuelle et interactive de l’avancement de l’utilisateur dans ses connaissances. |
| Carte globale | Carte de grande échelle regroupant plusieurs domaines, cours, chapitres ou notions. |
| Zone | Partie de la carte représentant un domaine, un cours, un chapitre ou un groupe de notions. |
| Point d’apprentissage | Élément de la carte permettant d’accéder à un contenu à apprendre. |
| Point d’évaluation | Élément de la carte permettant d’accéder à une évaluation, un boss ou un test. |
| Point de révision | Élément de la carte permettant d’accéder à une session de révision. |
| Zoom de carte | Mécanisme permettant de passer d’une vue globale à une vue plus détaillée. |

**Règles de structure**

- La carte de progression est une représentation visuelle de la progression, pas une nouvelle hiérarchie pédagogique.
- La carte peut représenter différents niveaux selon le contexte : domaines, cours, chapitres, sections ou notions.
- L’utilisateur peut zoomer ou naviguer dans la carte pour accéder à des contenus plus précis.
- Les éléments de carte peuvent changer d’apparence selon le thème choisi.
- Un même élément pédagogique peut être représenté différemment selon le thème sans changer sa nature réelle.

**Critères d’acceptation**

- L’utilisateur peut consulter une carte de progression.
- La carte peut afficher des domaines, cours, chapitres ou notions selon le niveau de zoom.
- L’utilisateur peut zoomer pour passer d’une vue globale à une vue détaillée.
- L’utilisateur peut sélectionner un point de la carte pour apprendre, tester ou réviser.
- La carte affiche l’état de maîtrise ou de progression des éléments représentés (issus de E10).
- L’apparence de la carte peut s’adapter au thème de gamification choisi.

### E14-US3 — Gagner des pièces et acheter des décorations

En tant qu’utilisateur, je veux gagner des pièces en apprenant, révisant et réussissant des évaluations afin de pouvoir acheter des éléments de décoration et personnaliser mon univers d’apprentissage.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Pièce | Monnaie interne gagnée par l’utilisateur grâce à ses actions d’apprentissage, de révision ou d’évaluation. |
| Gain de pièces | Attribution de pièces après une action utile : apprendre, réviser, réussir une évaluation, valider un boss ou maintenir une régularité. |
| Boutique de décoration | Espace où l’utilisateur peut dépenser ses pièces pour obtenir des éléments de décoration. |
| Élément de décoration | Objet visuel utilisé pour personnaliser un espace, une carte ou un univers selon le thème choisi. |
| Espace personnel | Zone personnalisable représentant l’univers d’apprentissage de l’utilisateur. |
| Décoration thématique | Élément de décoration adapté au thème choisi, par exemple médiéval, futuriste, militaire ou aventure. |

**Règles de structure**

- Les pièces sont une récompense de gamification, pas une mesure de maîtrise pédagogique.
- Le gain de pièces doit encourager les actions utiles : apprentissage, révision, évaluation, régularité et validation de défis.
- Les pièces ne doivent pas remplacer le score, le niveau ou l’état de maîtrise (gérés par E10).
- Les éléments de décoration sont cosmétiques : ils personnalisent l’expérience sans modifier la progression pédagogique réelle.
- Les décorations peuvent dépendre du thème choisi.

**Critères d’acceptation**

- L’utilisateur peut gagner des pièces en réalisant des actions d’apprentissage utiles.
- Le système peut attribuer des pièces après une révision, une évaluation réussie, un boss validé ou une progression significative.
- L’utilisateur peut consulter son nombre de pièces.
- L’utilisateur peut accéder à une boutique de décoration.
- L’utilisateur peut acheter des éléments de décoration avec ses pièces.
- Les éléments achetés peuvent être utilisés pour personnaliser un espace, une carte ou un univers d’apprentissage.
- Les éléments de décoration peuvent varier selon le thème de gamification choisi.

---

# Épique 15 — Plateforme, compte et conformité

## Objectif

Cadrer les fondations SaaS du produit : compte, authentification, conformité légale, notifications, quotas et préférences IA. Cette épique reste volontairement de haut niveau à ce stade : l’objectif est de poser le squelette pour ne pas oublier ces dimensions, tout en laissant la priorité au socle pédagogique (E1 à E14).

## Description

Cette épique recouvre tout ce qui n’est pas pédagogique mais qui conditionne un SaaS exploitable : cycle de vie du compte, sécurité, conformité RGPD, activation de la révision via notifications, modèle d’abonnement et personnalisation IA.

## Modèle d’affaires

L’objectif est de proposer un abonnement simple, mensuel ou annuel, sans facturation à l’usage. Le suivi de consommation par action et la facturation des dépassements ne sont pas exposés à l’utilisateur tant que cela peut être évité. Une limite interne d’usage raisonnable (fair use) peut exister côté plateforme pour se protéger des abus, sans être présentée comme un compteur quotidien à l’utilisateur. Une facturation au dépassement reste une option de repli envisageable uniquement si l’abonnement seul ne permet pas d’équilibrer les coûts.

## Frontières avec d’autres épiques

- **E13 vs E15** : E13 cadre l’expérience utilisateur SaaS (workspace, préférences pédagogiques, tableau de bord). E15 cadre la plateforme technique et juridique (compte, auth, RGPD, notifications, quotas IA).
- **E7 vs E15** : E7 produit le planning de révision. E15 fournit le canal d’activation (notification email, push, in-app) qui rend ce planning vivant.

## Features

| ID | Feature | Priorité | Statut | Module externe |
|---|---|---:|---|---|
| E15-F1 | Compte utilisateur | P1 | À cadrer | Aucun |
| E15-F2 | Authentification (login, mot de passe, SSO) | P1 | À cadrer | Aucun |
| E15-F3 | Récupération de mot de passe | P1 | À cadrer | Aucun |
| E15-F4 | Gestion des données personnelles | P1 | À cadrer | Aucun |
| E15-F5 | Export des données utilisateur (RGPD) | P1 | À cadrer | Aucun |
| E15-F6 | Suppression du compte et des données | P1 | À cadrer | Aucun |
| E15-F7 | Notifications de révision (email, push, in-app) | P1 | À cadrer | Aucun |
| E15-F8 | Limite interne anti-abus (fair use, non exposée à l’utilisateur) | P1 | À cadrer | Aucun |
| E15-F9 | Plans d’abonnement mensuel et annuel | P1 | À cadrer | Aucun |
| E15-F10 | Préférences IA (modèle, ton, langue) | P2 | Extension | Aucun |
| E15-F11 | Modération et signalement de contenu IA | P2 | Extension | Aucun |
| E15-F12 | Facturation au dépassement (option de repli) | P3 | Extension | Aucun |
| E15-F13 | Multi-utilisateur et rôles | P3 | Extension | Aucun |

## User stories

Les US ci-dessous couvrent les features prioritaires (P1). Les features P2/P3 (préférences IA, modération, facturation au dépassement, multi-utilisateur) seront cadrées ultérieurement.

### E15-US1 — Créer un compte

En tant que nouvel utilisateur, je veux créer un compte afin d’accéder à mon espace personnel et de commencer à apprendre.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Compte utilisateur | Identité personnelle permettant d’accéder au produit et de retrouver ses données. |
| Inscription | Processus de création d’un compte. |
| Identifiants | Couple email + mot de passe ou identité fournie par un SSO. |
| SSO | Connexion via un fournisseur externe comme Google, Apple ou Microsoft. |
| Vérification d’email | Étape confirmant que l’adresse email saisie appartient à l’utilisateur. |
| Acceptation des conditions | Étape obligatoire de validation des CGU et de la politique de confidentialité. |

**Règles de structure**

- Un compte ne peut être créé qu’avec une adresse email vérifiable ou un fournisseur SSO supporté.
- L’acceptation des CGU et de la politique de confidentialité est obligatoire à l’inscription.
- Le mot de passe doit respecter une politique de robustesse minimale (longueur, diversité de caractères).
- Le compte est créé désactivé tant que l’email n’est pas vérifié.

**Critères d’acceptation**

- L’utilisateur peut s’inscrire avec une adresse email et un mot de passe.
- L’utilisateur peut s’inscrire via un fournisseur SSO supporté.
- Un email de vérification est envoyé après inscription.
- Le compte est activé après clic sur le lien de vérification.
- Les CGU et la politique de confidentialité doivent être acceptées avant validation.
- Un workspace personnel (E13) est créé automatiquement après activation du compte.

### E15-US2 — Me connecter

En tant qu’utilisateur, je veux me connecter à mon compte afin de retrouver mes connaissances, mes révisions et ma progression.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Connexion | Action permettant à un utilisateur authentifié d’accéder à son espace. |
| Session | Période durant laquelle l’utilisateur est authentifié. |
| Déconnexion | Action mettant fin à la session active. |
| Échec d’authentification | Tentative refusée pour identifiants invalides ou compte non vérifié. |
| Verrouillage temporaire | Blocage d’une tentative de connexion après plusieurs échecs consécutifs. |

**Règles de structure**

- La session est invalidée après une période d’inactivité prolongée.
- Plusieurs échecs consécutifs déclenchent un verrouillage temporaire pour limiter les attaques par force brute.
- L’utilisateur peut se déconnecter à tout moment.
- L’utilisateur peut consulter la liste de ses sessions actives et révoquer une session distante.

**Critères d’acceptation**

- L’utilisateur peut se connecter avec ses identifiants email + mot de passe.
- L’utilisateur peut se connecter via un fournisseur SSO supporté.
- Une connexion réussie ouvre une session et affiche le tableau de bord (E13).
- Une connexion échouée affiche un message clair sans dévoiler quel champ est incorrect.
- L’utilisateur peut se déconnecter manuellement.
- Le système verrouille temporairement après plusieurs échecs consécutifs.

### E15-US3 — Récupérer mon mot de passe

En tant qu’utilisateur ayant oublié mon mot de passe, je veux pouvoir le réinitialiser afin de retrouver l’accès à mon compte.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Demande de réinitialisation | Action déclenchée par l’utilisateur depuis l’écran de connexion. |
| Lien de réinitialisation | URL à durée de validité limitée envoyée par email. |
| Nouveau mot de passe | Mot de passe choisi par l’utilisateur en remplacement de l’ancien. |
| Invalidation de sessions | Déconnexion automatique de toutes les sessions actives après changement. |

**Règles de structure**

- Le lien de réinitialisation a une durée de validité limitée et ne peut être utilisé qu’une seule fois.
- La page de demande de réinitialisation ne révèle pas si l’email saisi existe ou non dans le système.
- Après changement de mot de passe, toutes les sessions actives sont invalidées.

**Critères d’acceptation**

- L’utilisateur peut demander une réinitialisation depuis l’écran de connexion.
- Un email contenant un lien de réinitialisation est envoyé si l’adresse correspond à un compte.
- Le lien expire après un délai défini.
- L’utilisateur peut définir un nouveau mot de passe respectant la politique de robustesse.
- Toutes les sessions actives sont invalidées après changement.

### E15-US4 — Consulter et modifier mes données personnelles

En tant qu’utilisateur, je veux consulter et modifier mes données personnelles afin de garder mon profil à jour et exercer mes droits.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Profil | Ensemble des données personnelles associées à un compte. |
| Donnée personnelle | Information identifiant directement ou indirectement l’utilisateur. |
| Modification de profil | Action permettant de mettre à jour une donnée personnelle. |
| Changement d’email | Modification de l’adresse principale du compte, soumise à vérification. |
| Changement de mot de passe | Modification soumise à confirmation du mot de passe actuel. |

**Règles de structure**

- Le changement d’adresse email nécessite une vérification de la nouvelle adresse.
- Le changement de mot de passe nécessite la saisie du mot de passe actuel.
- Toute modification d’une donnée sensible déclenche une notification email à l’utilisateur.

**Critères d’acceptation**

- L’utilisateur peut consulter ses données personnelles depuis son espace.
- L’utilisateur peut modifier son nom, son email, son mot de passe et ses préférences de communication.
- Le changement d’email est effectif uniquement après vérification.
- L’utilisateur reçoit une confirmation par email après chaque modification sensible.

### E15-US5 — Exporter mes données

En tant qu’utilisateur, je veux exporter l’ensemble de mes données afin d’en conserver une copie ou de les réutiliser ailleurs (RGPD, droit à la portabilité).

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Export de données | Génération d’un fichier contenant l’intégralité des données personnelles et pédagogiques de l’utilisateur. |
| Format d’export | Format machine-lisible utilisé pour l’export (JSON, CSV ou archive). |
| Périmètre d’export | Ensemble des données incluses : profil, domaines, cours, notes, fiches, scores, historique. |
| Lien de téléchargement | URL temporaire et sécurisée permettant à l’utilisateur de récupérer son export. |

**Règles de structure**

- L’export couvre l’ensemble des données pédagogiques (E1 à E14) et des données de compte (E15).
- L’export est généré de manière asynchrone si le volume est important.
- Le lien de téléchargement est temporaire et expire après un délai défini.
- Les données sensibles comme le mot de passe ne sont jamais incluses dans l’export.

**Critères d’acceptation**

- L’utilisateur peut demander un export depuis son espace.
- Le système génère un fichier dans un format machine-lisible.
- L’utilisateur reçoit une notification dès que l’export est prêt.
- L’utilisateur peut télécharger l’export via un lien temporaire.
- L’export contient l’intégralité des données pédagogiques et de profil de l’utilisateur.

### E15-US6 — Supprimer mon compte

En tant qu’utilisateur, je veux pouvoir supprimer mon compte et mes données afin d’exercer mon droit à l’effacement.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Suppression de compte | Effacement définitif du compte et de ses données associées. |
| Confirmation de suppression | Étape explicite obligatoire avant suppression effective. |
| Délai de grâce | Période durant laquelle la suppression peut être annulée. |
| Donnée résiduelle | Donnée conservée après suppression pour des obligations légales (facturation, journaux de sécurité). |
| Anonymisation | Transformation rendant une donnée non rattachable à une personne identifiable. |

**Règles de structure**

- La suppression nécessite une confirmation explicite (saisie d’un mot ou du mot de passe).
- Un délai de grâce peut être appliqué avant suppression définitive.
- Certaines données peuvent être conservées sous forme anonymisée pour des obligations légales documentées.
- L’utilisateur reçoit un email de confirmation après suppression effective.

**Critères d’acceptation**

- L’utilisateur peut demander la suppression de son compte depuis son espace.
- Le système exige une confirmation explicite.
- Toutes les données pédagogiques de l’utilisateur sont supprimées au terme du processus.
- Les éventuelles données résiduelles sont documentées et anonymisées si possible.
- L’utilisateur reçoit une confirmation par email à l’issue de la suppression.

### E15-US7 — Recevoir des notifications de révision

En tant qu’utilisateur, je veux recevoir des notifications quand j’ai des notions à réviser afin de ne pas oublier ma session du jour et maintenir ma mémoire dans le temps.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Notification de révision | Message envoyé à l’utilisateur pour l’inviter à lancer une session de révision. |
| Canal de notification | Moyen de diffusion : email, push mobile, push web ou in-app. |
| Préférence de notification | Paramètre utilisateur indiquant quels canaux et fréquences sont activés. |
| Fenêtre horaire | Plage horaire durant laquelle l’utilisateur accepte d’être notifié. |
| Désinscription | Action permettant de désactiver totalement ou partiellement les notifications. |

**Règles de structure**

- L’utilisateur peut activer ou désactiver chaque canal indépendamment.
- L’utilisateur peut définir une fenêtre horaire et une fréquence maximale.
- Le contenu de la notification est généré à partir du planning de révision (E7).
- Les notifications respectent les choix d’opt-in liés au RGPD et la politique de communication.
- Une notification doit toujours proposer un lien de désinscription ou de gestion des préférences.

**Critères d’acceptation**

- L’utilisateur peut activer ou désactiver chaque canal de notification.
- L’utilisateur peut définir une fenêtre horaire de réception.
- Le système envoie les notifications selon les préférences et le planning E7.
- Chaque notification permet d’ouvrir directement la session de révision concernée.
- L’utilisateur peut se désinscrire à tout moment depuis le message ou son espace.

### E15-US8 — Souscrire à un abonnement mensuel ou annuel

En tant qu’utilisateur, je veux souscrire à un abonnement mensuel ou annuel afin d’accéder au produit selon une logique simple, sans avoir à suivre une consommation à l’usage.

**Mots-clés / vocabulaire codifié**

| Mot-clé | Définition produit |
|---|---|
| Abonnement | Contrat récurrent permettant l’accès au produit pendant une période donnée. |
| Période d’abonnement | Durée couverte par un paiement : mensuelle ou annuelle. |
| Renouvellement automatique | Reconduction de l’abonnement à l’échéance, sauf désactivation par l’utilisateur. |
| Résiliation | Action permettant à l’utilisateur d’arrêter le renouvellement automatique. |
| Limite interne de fair use | Garde-fou technique côté plateforme pour prévenir les abus, non exposé comme compteur à l’utilisateur. |
| Mode dégradé temporaire | Réponse possible en cas de dépassement de fair use : ralentissement ou message d’attente, sans facturation surprise. |

**Règles de structure**

- L’abonnement est mensuel ou annuel, sans suivi de consommation présenté à l’utilisateur.
- La limite interne de fair use n’est pas affichée comme un compteur ; elle sert uniquement à se protéger d’usages anormalement intensifs.
- En cas de dépassement de fair use, le système privilégie un mode dégradé temporaire à un blocage brutal ou à une facturation au dépassement.
- La facturation au dépassement (E15-F12) reste une option de repli, à n’activer que si l’abonnement seul ne permet pas d’équilibrer les coûts. Dans ce cas, elle ferait l’objet d’une US dédiée et d’un consentement explicite.
- L’utilisateur peut résilier son abonnement à tout moment ; l’accès reste actif jusqu’à la fin de la période en cours.

**Critères d’acceptation**

- L’utilisateur peut souscrire un abonnement mensuel ou annuel.
- L’utilisateur peut consulter le statut et l’échéance de son abonnement.
- L’utilisateur peut résilier le renouvellement automatique sans perdre l’accès jusqu’à l’échéance.
- Aucun compteur de consommation par action n’est exposé à l’utilisateur tant que ce n’est pas nécessaire.
- En cas d’usage anormalement intensif, le système peut appliquer un mode dégradé temporaire avec un message explicite, sans facturer de dépassement.

---

# Périmètre de l’application finale

## Objectif produit

Décrire l’application cible complète, sans découpage en version minimale.

L’application finale doit couvrir toute la boucle d’apprentissage :

```txt
Créer une connaissance
→ Importer ou générer des sources
→ Structurer un cours
→ Comprendre
→ Apprendre avec plusieurs formats
→ Poser des questions à l’IA
→ S’évaluer
→ Réviser dans le temps
→ Visualiser sa progression
→ Enrichir automatiquement les connaissances
```

## Fonctionnalités attendues dans l’application finale

| Épique | Fonctionnalités attendues |
|---|---|
| E1 | Domaines, cours, modules, chapitres, sections, notions, tags, cartographie relationnelle simple, arbre de progression |
| E2 | Import texte, PDF, DOC/DOCX, livres, pages web, vidéos, audios, images, extraction et rattachement aux connaissances |
| E3 | Génération de plans et cours structurés depuis un sujet ou plusieurs sources, modules, chapitres, sections, notions, tags, liens simples, mode compréhension initiale, mode 80/20, mode approfondi, exemples, fiches, mode audio, mode vidéo simple, cas pratiques |
| E4 | Lecture, notes, fiches modifiables, focus, audio, vidéo, arbre, carte mentale |
| E5 | Assistant IA contextualisé, explication, reformulation, correction, mode socratique, oral, examen oral |
| E6 | QCM, vrai/faux, réponses courtes, questions ouvertes, cas pratiques, exercices adaptés au domaine, schémas, correction IA |
| E7 | Révision espacée, planning, détection d’oubli, historique, entretien long terme, révision orale |
| E8 | Auto-enrichissement IA, demande d’ajout utilisateur, veille, recherche, recherche d’approfondissement, cadrage de recherche, comparaison avec l’existant, validation, tags d’enrichissement, nouveautés à réviser |
| E9 | Annotations critiques, obsolescence, contradictions, comparaison ancienne / nouvelle approche |
| E10 | Score, niveau, pourcentage, état de maîtrise, notion fragile, chapitre validé, agrégation par chapitre/cours/domaine, historique d’évolution |
| E11 | Mode livre complet, mode apprentissage ciblé, extraction de notions, identification des notions déjà maîtrisées, inconnues ou fragiles, intégration dans la base de connaissances, progression de lecture |
| E12 | Knowledge graph avancé, relations typées, prérequis, trous de connaissance, parcours recommandés |
| E13 | Workspace, préférences d’apprentissage, objectifs, tableau de bord, historique, logique SaaS |
| E14 | XP, badges, quêtes, boss-récompense, streak, thèmes de gamification, grades thématiques, carte de progression interactive, pièces, boutique de décoration, personnalisation cosmétique |
| E15 | Compte, authentification, RGPD, export et suppression de données, notifications de révision, abonnement mensuel et annuel, fair use interne, préférences IA, modération, multi-utilisateur |

---

# Roadmap conceptuelle

La roadmap ne sert pas ici à réduire le produit à une version minimale, mais à organiser la réflexion sur l’application finale.

## Phase 1 — Socle de connaissance

Objectif : définir toute la logique centrale de structuration.

- Domaines.
- Cours.
- Modules.
- Chapitres.
- Sections.
- Notions.
- Sources.
- Liens entre notions.
- Niveaux de maîtrise.
- Arbre de progression.

## Phase 2 — Apprentissage et assistant IA

Objectif : définir l’expérience d’apprentissage complète.

- Mode lecture.
- Mode compréhension initiale.
- Mode 80/20.
- Mode approfondi.
- Mode audio.
- Mode vidéo simple.
- Prise de notes pendant l’apprentissage.
- Fiches générées par IA et modifiables par l’utilisateur.
- Chat contextualisé.
- Explications par niveau.
- Reformulations.
- Analogies.
- Correction intelligente.
- Mode socratique.

## Phase 3 — Évaluation et révision

Objectif : définir les mécanismes de maîtrise durable.

- Questions générées.
- Questions ouvertes.
- Cas pratiques.
- Exercices adaptés au domaine étudié.
- Évaluation orale.
- Score de maîtrise.
- Planning de révision.
- Détection d’oubli.
- Historique de progression.
- Boss de chapitre.

## Phase 4 — Enrichissement et esprit critique

Objectif : rendre les connaissances vivantes.

- Import avancé.
- Mode livre avec lecture complète et apprentissage ciblé.
- Auto-enrichissement IA.
- Demande d’ajout utilisateur.
- Cadrage de recherche avant enrichissement.
- Recherche régulière.
- Détection du déjà étudié.
- Propositions d’ajout.
- Nouveautés à réviser.
- Annotations critiques.
- Gestion des contradictions.

## Phase 5 — Visualisation, gamification et SaaS

Objectif : finaliser l’expérience produit complète.

- Knowledge graph avancé.
- Cartographie visuelle.
- Arbre de compétences.
- Carte de progression interactive.
- Thèmes de gamification.
- Grades thématiques.
- Pièces gagnées par l’apprentissage.
- Boutique de décoration.
- Personnalisation cosmétique de l’univers d’apprentissage.
- XP.
- Badges.
- Quêtes.
- Tableau de bord.
- Workspace.
- Préférences d’apprentissage.
- Logique SaaS.
- Multi-utilisateur.
- Applications desktop.

---

# Questions à traiter ensuite

## Questions produit

- Quelle est la granularité idéale d’une notion ?
- Est-ce qu’une notion peut appartenir à plusieurs cours ?
- Comment gérer les domaines très différents comme langues, code, histoire ou maths ?
- Quel niveau d’automatisation laisser à l’IA ?
- Quels contenus doivent toujours être validés par l’utilisateur ?
- Quels thèmes de gamification doivent être cadrés en premier : médiéval, futuriste, militaire ou aventure ?
- Quelles actions doivent permettre de gagner des pièces sans encourager une gamification superficielle ?
- Quels éléments de décoration doivent être communs à tous les thèmes et lesquels doivent être spécifiques à un thème ?

## Questions pédagogiques

- Comment calculer précisément le score de maîtrise ?
- Comment distinguer lu, compris, appliqué, maîtrisé et transférable ?
- Quelle fréquence de révision appliquer ?
- Comment éviter que l’utilisateur révise trop de choses ?
- Comment rendre le système motivant sans être infantile ?

## Questions IA

- Comment limiter les hallucinations ?
- Comment tracer les sources ?
- Comment juger la pertinence d’un ajout ?
- Comment détecter le déjà étudié ?
- Comment gérer les contradictions entre sources ?

## Questions UX

- Comment afficher l’arbre de connaissance sans surcharger l’écran ?
- Comment rendre le tableau de bord immédiatement utile ?
- Comment faire comprendre les niveaux de maîtrise ?
- Comment présenter les ajouts IA de manière claire ?
- Comment représenter une carte de progression zoomable sans masquer la structure pédagogique réelle ?
- Comment afficher les pièces, la boutique et les décorations sans distraire de l’apprentissage ?
- Comment rendre le mode lecture agréable ?

---

# Prochaine étape proposée

Transformer ce backlog en tickets détaillés, en gardant une vision d’application finale.

## Lecture en 5 couches

Plutôt qu’un ordre linéaire, le backlog se lit comme cinq couches superposées. Chaque couche dépend de la précédente.

| Couche | Rôle | Épiques |
|---|---|---|
| 1. Socle | Fondations produit et plateforme | E13 workspace, E1 modèle de connaissance, E10 maîtrise, E15 compte / conformité |
| 2. Production de contenu | Faire entrer ou produire de la connaissance | E2 import, E3 génération, E11 livre |
| 3. Boucle d’apprentissage | Apprendre, comprendre, valider, retenir | E4 apprendre, E5 assistant IA, E6 évaluer, E7 réviser |
| 4. Intelligence longue durée | Maintenir la connaissance vivante et critique | E8 enrichissement, E9 esprit critique, E12 graphe avancé |
| 5. Motivation | Habiller et soutenir l’engagement | E14 gamification et personnalisation |

## Ordre d’exécution conseillé

L’ordre ci-dessous traverse les couches en privilégiant la valeur produit la plus tôt possible :

1. Épique 13 — Workspace et tableau de bord.
2. Épique 1 — Modèle de connaissance.
3. Épique 10 — Moteur de maîtrise.
4. Épique 15 — Compte et conformité (P1 prioritaires uniquement).
5. Épique 2 — Import texte/PDF.
6. Épique 3 — Génération de cours.
7. Épique 4 — Apprentissage multimodal.
8. Épique 5 — Chat IA contextualisé.
9. Épique 6 — Évaluation.
10. Épique 7 — Révision.
11. Épique 8 — Enrichissement IA.
12. Épique 9 — Annotations critiques.
13. Épique 11 — Mode livre.
14. Épique 12 — Knowledge Graph avancé.
15. Épique 14 — Gamification et personnalisation.

---

# Architecture technique (provisoire)

Cette section est un repère technique placé temporairement à la fin du backlog produit. Elle sera extraite plus tard dans un backlog tech dédié.

## Plateformes cibles

| Plateforme | Wrapper / Runtime |
|---|---|
| Web (navigateur) | Build web standard |
| Windows | Tauri 2 (charge la build web) |
| macOS Apple Silicon | Tauri 2 (charge la build web) |
| Linux | Tauri 2 (charge la build web) |
| iOS | Expo + React Native |
| Android | Expo + React Native |

## Stack arrêtée

| Couche | Choix |
|---|---|
| Langage | TypeScript strict partout |
| Frontend web | React 19 + Vite + TanStack Router + Tailwind + shadcn/ui |
| Desktop | Tauri 2 (charge la build web) |
| Mobile | Expo + React Native + NativeWind |
| Monorepo | pnpm workspaces (Turborepo possible plus tard) |
| Design system | Tokens partagés, composants doublés mais cohérents |
| Backend | À cadrer dans une phase dédiée |

## Structure monorepo prévue

```
knowledge/
├── apps/
│   ├── web/          ← React + Vite (Web)
│   ├── desktop/      ← Tauri 2 qui charge apps/web (Windows / macOS / Linux)
│   ├── mobile/       ← Expo (iOS / Android)
│   └── api/          ← Backend (à cadrer)
└── packages/
    ├── core/         ← types, business logic, validators (Zod)
    ├── api-client/   ← client typé partagé web + mobile
    └── ui-tokens/    ← couleurs, espacements, typo, motion
```

## Décisions clés

### D1 — Tauri pour desktop

- **Contexte** : besoin de couvrir Windows, macOS Apple Silicon et Linux à coût marginal faible.
- **Décision** : Tauri 2 plutôt qu’Electron, Tauri 2 mobile non retenu.
- **Conséquences** : binaires légers, sécurité renforcée, réutilisation directe de la build web. UI desktop = webview, pas natif (acceptable pour le périmètre Knowledge).

### D2 — React Native (Expo) pour mobile

- **Contexte** : mobile en canal prioritaire, UX devant être fluide, solo dev avec Claude.
- **Décision** : Expo + React Native, plutôt que natif pur (Swift/Kotlin) ou Capacitor.
- **Conséquences** : UX mobile à composants natifs, ecosystem mature (push, IAP, OTA), un seul langage TypeScript des deux côtés. Léger doublon UI accepté car l’UI prévue est simple.

### D3 — Pas de Tamagui

- **Contexte** : Tamagui permettrait un seul codebase UI web + mobile.
- **Décision** : ne pas utiliser Tamagui en phase 1. Tokens partagés et composants doublés à la place.
- **Conséquences** : duplication assumée d’environ 30 à 50 composants UI sur la durée du projet. Bénéfice : vélocité IA maximale (stack mainstream très bien couverte par Claude), aucun pari sur la pérennité d’une lib de niche. Migration vers Tamagui possible plus tard si la duplication devient un coût réel.

### D4 — NativeWind sur mobile

- **Contexte** : volonté de partager la grammaire de styling entre web et mobile.
- **Décision** : NativeWind (Tailwind pour React Native) côté mobile.
- **Conséquences** : même syntaxe `className` des deux côtés, cohérence visuelle facilitée, vélocité accrue.

### D5 — Monorepo pnpm

- **Contexte** : trois apps qui partagent du code (types, client API, tokens).
- **Décision** : pnpm workspaces, Turborepo en option si la CI le justifie plus tard.
- **Conséquences** : partage propre via `packages/*`, installation rapide, build orchestré quand nécessaire.

## À cadrer plus tard

- Backend (Node ou Python, framework, ORM, queues, jobs IA).
- Base de données (PostgreSQL + pgvector pressenti pour la comparaison sémantique transverse).
- Stockage de fichiers (S3 ou Cloudflare R2 pour PDF, livres, audio).
- Authentification (Clerk pressenti pour gagner du temps sur E15-US1/US2/US3).
- Abonnement et IAP (RevenueCat pressenti pour unifier iOS / Android / web — E15-US8).
- Notifications push (Expo Push, OneSignal ou FCM — E15-US7).
- Stratégie offline (SQLite local, sync serveur, gestion des conflits).
- CI/CD (EAS Build pour mobile, GitHub Actions pour web/desktop, signature et notarisation).
- Observabilité (logs, traces, erreurs front et back).
