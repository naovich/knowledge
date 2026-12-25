# Knowledge — Concept produit

## Démarrer

Il faut [Node.js 24](https://nodejs.org) ou plus récent et `pnpm` (`corepack enable`).

1. Place ces dépôts côte à côte dans le même dossier, sur la branche `develop` :

   ```txt
   knowledge
   s1-document-preparation-api   import des documents
   s2-semantic-analysis-api      analyse des documents
   s4-research-critique-api      recherche sur le web (facultatif)
   ```

2. Dans `knowledge`, copie `.env.example` sous le nom `.env` et ajoute la clé d’un fournisseur d’IA. Sans clé, l’application marche, mais l’IA n’écrit rien.
3. Lance :

   ```sh
   pnpm install
   pnpm start
   ```

L’application s’ouvre sur http://127.0.0.1:5173. La première fois, `pnpm start` installe et construit aussi les services voisins. `Ctrl+C` arrête tout. Les journaux sont dans `.knowledge-logs`.

`KNOWLEDGE_S1_DIR`, `KNOWLEDGE_S2_DIR` et `KNOWLEDGE_S4_DIR` indiquent un autre emplacement pour ces dépôts. Mets `KNOWLEDGE_S3_<NOM>_MODEL=0` dans `.env` pour couper une seule fonction d’IA, par exemple `KNOWLEDGE_S3_TUTOR_MODEL=0` pour l’assistant.

### Sauvegarder tes données

Tes cours, notes, documents et révisions sont dans le dossier `.knowledge-data`.

- Dans l’application : Réglages, Mon espace, « Télécharger une sauvegarde ».
- Dans le terminal : `pnpm backup` ou `pnpm backup mon-fichier.tar.gz`.
- Pour restaurer, arrête Knowledge puis lance `pnpm restore mon-fichier.tar.gz`. Les données remplacées sont gardées à côté, dans `.knowledge-data.avant-<date>`.

La sauvegarde n’est pas chiffrée. Elle ne contient pas tes clés d’IA.

### Vérifier le code

`pnpm lint`, `pnpm typecheck`, `pnpm test` et `pnpm test:acceptance`. GitHub ne lance aucun test : lance ces commandes avant chaque envoi.

## 1. Vision générale

Knowledge est une plateforme d’apprentissage, de révision et de mémorisation assistée par IA.

L’objectif est de permettre à un utilisateur d’apprendre n’importe quel domaine : développement informatique, infrastructure, mathématiques, langues, histoire, sciences, culture générale, etc.

Le produit fonctionne comme une mémoire pédagogique personnelle : l’utilisateur peut importer, créer, organiser, comprendre, tester, réviser et faire évoluer ses connaissances dans le temps.

Le backlog produit détaillé est dans [PO/backlog.md](PO/backlog.md). Ce README donne une synthèse alignée avec ce backlog.

## 2. Positionnement

Knowledge n’est pas seulement un outil de notes, un générateur de flashcards ou un chatbot.

C’est une plateforme complète qui transforme des sources brutes en contenus d’apprentissage structurés, interactifs, évaluables et révisables.

Le système doit permettre de :

- structurer un domaine en cours, modules, chapitres, sections et notions ;
- importer des sources comme des PDF, DOC/DOCX, livres, textes, pages web, vidéos, audios ou images ;
- générer des contenus pédagogiques avec l’IA ;
- apprendre via lecture, fiche, audio, vidéo, carte mentale ou arbre de progression ;
- poser des questions à un assistant IA contextualisé ;
- s’évaluer intelligemment ;
- réviser dans le temps ;
- suivre son niveau de maîtrise ;
- enrichir les cours avec de nouvelles informations pertinentes ;
- garder une trace critique des sources, contradictions et obsolescences.

## 3. Structure de connaissance

La connaissance est organisée de manière hiérarchique, mais peut aussi être reliée transversalement.

Structure principale :

```txt
Workspace
  → Domaine
    → Cours
      → Module
        → Chapitre
          → Section
            → Notion
              → éléments internes : source, note, fiche, exercice, évaluation, révision
```

Le `Parcours` n’est pas un niveau hiérarchique et n’est pas une entité stockée par défaut. C’est un concept navigationnel : un chemin recommandé à travers un ou plusieurs cours. Il peut être matérialisé dans certains contextes, par exemple un parcours livre ou un parcours selon prérequis.

Exemple :

```txt
Domaine : Informatique
Cours : Node.js avancé
Module : Architecture
Chapitre : Event-driven architecture
Section : Message broker
Notion : Idempotence
Sources : PDF, DOC/DOCX, article, vidéo, schéma
Évaluations : QCM, question ouverte, cas pratique
Révisions : flashcards, oral, cas pratique, rappel intelligent
Parcours recommandé : Développement Backend
```

## 4. Maîtrise et progression

Le moteur de maîtrise mesure l’apprentissage réel. Une notion ne doit pas être considérée comme maîtrisée simplement parce qu’elle a été lue.

Le backlog distingue :

- `Niveau cible` : niveau de profondeur attendu pour un cours, une notion ou un objectif d’apprentissage ;
- `Score de maîtrise` : valeur calculée représentant la maîtrise d’un contenu par rapport au niveau cible actuel ;
- `Niveau de maîtrise` : niveau qualitatif d’apprentissage dérivé du score ;
- `Pourcentage de maîtrise` : représentation chiffrée de la progression par rapport au niveau cible actuel ;
- `État de maîtrise` : non commencé, découverte, fragile, en progression, maîtrisé, avancé ;
- `Notion fragile` : notion dont la maîtrise est faible, instable ou en baisse.

En V1, un contenu a un seul score de maîtrise actif, calculé par rapport au niveau cible actuel de l’utilisateur, du cours ou de l’objectif d’apprentissage.

Le moteur de maîtrise est porté par l’épique 10. La gamification utilise ces données, mais ne les remplace pas.

## 5. Modes d’apprentissage

Knowledge sépare la production des contenus, leur consommation et les interactions IA.

| Zone | Responsabilité |
|---|---|
| Génération IA | Produire plans, cours, fiches, exemples, audio, vidéo simple, cas pratiques. |
| Consommation | Lire, écouter, regarder, consulter des fiches, utiliser le focus, l’arbre ou la carte mentale. |
| Assistant IA | Chat contextualisé, explication, reformulation, correction, mode socratique, oral conversationnel. |
| Évaluation | QCM, vrai/faux, réponses courtes, questions ouvertes, cas pratiques, oral, schémas. |
| Révision | Planning, flashcards, questions ouvertes, notions fragiles, entretien long terme, révision orale. |
| Livre | Étudier un livre ou long document comme parcours dédié, après import par le système d’ingestion. |

## 6. Mode livre

Le livre est une source longue. Il n’est pas un niveau hiérarchique entre domaine, cours, module ou chapitre.

Le mode livre permet :

1. de préparer un livre importé pour l’étude ;
2. de détecter sa structure ;
3. de créer un parcours livre dédié ;
4. de choisir entre lecture complète et apprentissage ciblé ;
5. d’extraire des notions ;
6. d’identifier les notions déjà maîtrisées, inconnues ou fragiles ;
7. d’intégrer certaines notions dans la base de connaissances ;
8. de conserver le lien avec le livre source.

## 7. Assistant IA pédagogique

L’IA doit agir comme un tuteur pédagogique, pas seulement comme un chatbot générique.

Elle doit pouvoir :

- expliquer une notion simplement ;
- reformuler à différents niveaux ;
- donner des analogies ;
- poser des questions ;
- corriger une réponse ;
- challenger le raisonnement de l’utilisateur ;
- détecter les incompréhensions ;
- proposer quoi réviser ensuite ;
- transformer une ou plusieurs sources en cours ;
- enrichir un cours existant.

Le chat IA doit toujours être contextualisé.

Exemple de contexte :

```txt
Utilisateur : Nadhoir
Domaine : Informatique
Cours : AWS
Chapitre : VPC
Objectif : Comprendre puis réviser
Niveau actuel : Découverte
Sources disponibles : cours interne, PDF importé, notes personnelles, recherche validée
```

## 8. Enrichissement et esprit critique

Knowledge doit aider l’utilisateur à maintenir ses connaissances vivantes.

L’IA peut rechercher ou proposer de nouvelles informations, mais ces ajouts doivent rester contrôlés, comparés avec l’existant et traçables.

Décisions IA possibles :

| Décision | Description |
|---|---|
| À ajouter | Information nouvelle, utile et pertinente. |
| À ignorer | Information faible, peu fiable ou hors sujet. |
| Déjà étudié | Information déjà connue ou déjà présente. |
| À remplacer | Information existante devenue obsolète. |
| À annoter | Information qui ajoute une nuance ou une mise à jour. |
| Approfondissement | Information utile mais trop avancée pour le niveau actuel. |

Les annotations critiques signalent les informations anciennes, discutables, contextuelles, controversées ou obsolètes. L’IA ne doit pas modifier silencieusement un contenu important : elle doit proposer une annotation et laisser une trace.

## 9. Visualisations

Knowledge distingue plusieurs représentations :

| Visualisation | Rôle | Épique |
|---|---|---|
| Arbre de progression | Représentation hiérarchique de la structure pédagogique, affichable en vue globale de la bibliothèque ou en vue détaillée par domaine, cours, module ou chapitre. | E1 |
| Cartographie relationnelle | Vue simple des liens entre notions. Elle montre quelles notions sont connectées, sans qualifier précisément la nature du lien. | E1 |
| Knowledge Graph | Graphe de connaissance avec relations typées entre notions. Il indique la nature des liens et permet de calculer des prérequis, trous de connaissance et parcours recommandés. | E12 |
| Carte de progression | Visualisation gamifiée de l’arbre, avec thème, zoom et points d’interaction. | E14 |

## 10. Gamification

La gamification doit soutenir l’apprentissage réel sans remplacer la mesure pédagogique.

Elle peut inclure :

- XP ;
- badges ;
- quêtes ;
- boss-récompense ;
- streak souple ;
- thèmes de gamification ;
- grades thématiques ;
- carte de progression interactive ;
- pièces ;
- boutique de décoration ;
- personnalisation cosmétique.

Le score, le niveau, le pourcentage et l’état de maîtrise restent gérés par le moteur de maîtrise.

## 11. Grandes épiques produit

| Épique | Fonctionnalités attendues |
|---|---|
| E1 | Domaines, cours, modules, chapitres, sections, notions, tags, cartographie relationnelle simple, arbre de progression. |
| E2 | Import texte, PDF, DOC/DOCX, livres, pages web, vidéos, audios, images, extraction et rattachement aux connaissances. |
| E3 | Génération de plans et cours structurés depuis un sujet ou plusieurs sources, modules, chapitres, sections, notions, tags, liens simples, mode compréhension initiale, mode 80/20, mode approfondi, exemples, fiches, audio, vidéo simple, cas pratiques. |
| E4 | Lecture, notes, fiches modifiables, focus, audio, vidéo, arbre, carte mentale. |
| E5 | Assistant IA contextualisé, explication, reformulation, correction, mode socratique, oral, examen oral. |
| E6 | QCM, vrai/faux, réponses courtes, questions ouvertes, cas pratiques, exercices adaptés au domaine, schémas, correction IA. |
| E7 | Révision espacée, planning, détection d’oubli, historique, entretien long terme, révision orale. |
| E8 | Auto-enrichissement IA, demande d’ajout utilisateur, veille, recherche d’approfondissement, comparaison avec l’existant, validation, tags d’enrichissement, nouveautés à réviser. |
| E9 | Annotations critiques, obsolescence, contradictions, comparaison ancienne / nouvelle approche. |
| E10 | Score, niveau, pourcentage, état de maîtrise, notion fragile, chapitre validé, agrégation et historique d’évolution. |
| E11 | Mode livre complet, apprentissage ciblé, extraction de notions, intégration dans la base de connaissances, progression de lecture. |
| E12 | Knowledge Graph avancé, relations typées, prérequis, trous de connaissance, parcours recommandés. |
| E13 | Workspace, préférences d’apprentissage, objectifs, tableau de bord, historique, logique SaaS. |
| E14 | XP, badges, quêtes, récompenses, thèmes, carte interactive, pièces, boutique, personnalisation cosmétique. |
| E15 | Compte, authentification, RGPD, export/suppression de données, notifications, abonnement, fair use, préférences IA, modération, multi-utilisateur. |

## 12. Lecture en 5 couches

| Couche | Rôle | Épiques |
|---|---|---|
| 1. Socle | Fondations produit et plateforme | E13 workspace, E1 modèle de connaissance, E10 maîtrise, E15 compte / conformité |
| 2. Production de contenu | Faire entrer ou produire de la connaissance | E2 import, E3 génération, E11 livre |
| 3. Boucle d’apprentissage | Apprendre, comprendre, valider, retenir | E4 apprendre, E5 assistant IA, E6 évaluer, E7 réviser |
| 4. Intelligence longue durée | Maintenir la connaissance vivante et critique | E8 enrichissement, E9 esprit critique, E12 graphe avancé |
| 5. Motivation | Habiller et soutenir l’engagement | E14 gamification et personnalisation |

## 13. Ordre d’exécution conseillé

1. Épique 13 — Workspace et tableau de bord.
2. Épique 1 — Modèle de connaissance.
3. Épique 10 — Moteur de maîtrise.
4. Épique 15 — Compte et conformité.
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

## 14. Questions à approfondir

- Quelle est la granularité idéale d’une notion ?
- Est-ce qu’une notion peut appartenir à plusieurs cours ?
- Comment gérer des domaines très différents comme langues, code, histoire ou maths ?
- Comment calculer précisément le score de maîtrise ?
- Comment distinguer lu, compris, appliqué, maîtrisé et transférable ?
- Quels contenus doivent toujours être validés par l’utilisateur ?
- Comment limiter les hallucinations IA ?
- Comment tracer les sources ?
- Comment gérer les contradictions entre sources ?
- Comment rendre le système motivant sans être infantile ?

## 15. Synthèse

Knowledge doit devenir un système d’apprentissage vivant.

L’utilisateur ne se contente pas de stocker des notes : il construit une mémoire active, structurée, évaluée, révisée et enrichie dans le temps.

Phrase produit possible :

> Knowledge transforme n’importe quelle source en parcours d’apprentissage structuré, interactif, révisable et vivant.
