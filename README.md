

# Knowledge — Concept produit

## 1. Vision générale

Knowledge est un logiciel d’apprentissage, de révision et de mémorisation assisté par IA.

L’objectif est de permettre à un utilisateur d’apprendre n’importe quel domaine : développement informatique, infrastructure, mathématiques, langues, histoire, sciences, culture générale, etc.

Le logiciel doit fonctionner comme une mémoire pédagogique personnelle : l’utilisateur peut importer, créer, organiser, comprendre, réviser et tester ses connaissances dans le temps.

Le produit doit être pensé dès le départ comme un SaaS commercialisable, même si la première version sera utilisée par un seul utilisateur.

## 2. Positionnement

Knowledge n’est pas seulement un outil de notes, un générateur de flashcards ou un chatbot.

C’est une plateforme complète qui transforme des connaissances brutes en parcours d’apprentissage actifs.

Le système doit permettre de :

- structurer un domaine en cours, modules, chapitres et notions ;
- importer des sources comme des PDF, livres, textes, pages web, vidéos ou audios ;
- générer des contenus pédagogiques avec l’IA ;
- apprendre via texte, image, audio, vidéo ou conversation ;
- poser des questions à l’IA ;
- s’évaluer intelligemment ;
- réviser dans le temps ;
- suivre son niveau de maîtrise ;
- enrichir automatiquement les cours avec de nouvelles informations pertinentes.

## 3. Structure de connaissance

La connaissance doit être organisée de manière hiérarchique, mais aussi reliée transversalement.

Structure principale :

```txt
Workspace
  → Domaine
    → Parcours
      → Cours
        → Module
          → Chapitre
            → Section
              → Notion
                → Ressource
                → Exercice
                → Évaluation
                → Révision
```

Exemple :

```txt
Domaine : Informatique
Parcours : Développement Backend
Cours : Node.js avancé
Module : Architecture
Chapitre : Event-driven architecture
Section : Message broker
Notion : Idempotence
Ressources : PDF, article, vidéo, schéma
Évaluations : QCM, question ouverte, cas pratique
Révisions : flashcards, oral, cas pratique, rappel intelligent
```

## 4. Niveaux de maîtrise

Chaque notion, chapitre, module ou cours peut avoir un niveau de maîtrise.

Le niveau ne doit pas seulement représenter le fait d’avoir lu un contenu, mais aussi la capacité réelle à comprendre, appliquer, expliquer et transférer la connaissance.

| Niveau | Nom | Description |
|---|---|---|
| 0 | Compréhension initiale | L’utilisateur veut seulement comprendre le sujet. Il n’a pas forcément lu le cours ou étudié la notion. Il démarre depuis une intention de compréhension. |
| 1 | Découverte | L’utilisateur a lu, écouté ou parcouru le contenu une première fois. |
| 2 | Compréhension | L’utilisateur peut expliquer simplement la notion avec ses mots. |
| 3 | Application | L’utilisateur peut appliquer la notion dans un exercice ou un cas simple. |
| 4 | Maîtrise | L’utilisateur peut répondre correctement dans plusieurs contextes et éviter les pièges classiques. |
| 5 | Transfert / enseignement | L’utilisateur peut appliquer la notion à un problème nouveau ou l’expliquer clairement à quelqu’un d’autre. |

Le niveau 0 est important : il permet de démarrer sans prérequis. Le logiciel doit pouvoir accompagner quelqu’un qui dit simplement : “Je veux comprendre ce sujet”.

## 5. Modes d’apprentissage

Le logiciel doit proposer plusieurs modes d’apprentissage.

| Mode | Description |
|---|---|
| Lecture | Texte structuré, chapitres, sections, fiches et illustrations. |
| Audio | Cours récité, résumé audio ou explication orale. |
| Vidéo | Vidéo importée ou support généré. |
| Livre | Étude approfondie d’un livre, chapitre par chapitre. |
| Chat IA | Questions/réponses contextualisées sur le cours. |
| Oral IA | Discussion vocale, révision orale ou examen oral. |
| Fiche | Résumé synthétique pour réviser rapidement. |
| Carte mentale | Vue globale d’un sujet. |
| Arbre de connaissance | Visualisation stylée des connaissances liées entre elles. |

## 6. Mode livre

Le mode livre permet d’importer un livre ou un long document et de l’étudier de manière structurée.

Fonctionnement souhaité :

1. L’utilisateur importe un livre ou un PDF.
2. L’IA détecte les chapitres, sections, notions et idées principales.
3. Le livre devient un parcours d’apprentissage.
4. Chaque chapitre peut produire :
   - un résumé ;
   - une fiche ;
   - des questions ;
   - des exercices ;
   - des citations importantes ;
   - des notions liées ;
   - des annotations critiques.
5. L’utilisateur peut étudier uniquement le livre ou intégrer certaines connaissances dans sa base générale.

Exemple :

```txt
Livre : Clean Code
Chapitre : Meaningful Names
→ Notions détectées : nommage, intention, lisibilité, cohérence
→ Ajout possible dans : Software Craftsmanship
→ Annotation critique : certains exemples doivent être adaptés aux pratiques modernes TypeScript / JavaScript
```

## 7. Assistant IA pédagogique

L’IA doit agir comme un tuteur pédagogique, pas seulement comme un chatbot générique.

Elle doit pouvoir :

- expliquer une notion simplement ;
- reformuler à différents niveaux ;
- donner des analogies ;
- générer des exemples ;
- poser des questions ;
- corriger une réponse ;
- challenger le raisonnement de l’utilisateur ;
- détecter les incompréhensions ;
- proposer quoi réviser ensuite ;
- transformer une source en cours ;
- enrichir un cours existant.

Le chat IA doit toujours être contextualisé.

Exemple de contexte :

```txt
Utilisateur : Nadhoir
Domaine : Informatique
Cours : AWS
Chapitre : VPC
Objectif : Comprendre puis réviser
Niveau actuel : 1 — Découverte
Sources disponibles : cours interne, PDF importé, notes personnelles, recherche web validée
```

## 8. Évaluation intelligente

L’évaluation doit vérifier la compréhension réelle, pas seulement la mémorisation exacte.

Types d’évaluation possibles :

| Type | Exemple |
|---|---|
| QCM | Choisir la bonne réponse. |
| Vrai/faux | Vérifier une affirmation. |
| Réponse courte | Définir une notion. |
| Question ouverte | Expliquer un concept avec ses mots. |
| Cas pratique | Résoudre un problème concret. |
| Exercice de code | Écrire ou corriger du code. |
| Oral | Expliquer une notion à voix haute. |
| Image / schéma | Analyser une architecture ou un visuel. |
| Projet | Construire une solution complète. |

L’IA doit être capable d’analyser une réponse même si elle n’est pas exactement identique à une réponse attendue.

Critères possibles :

| Critère | Description |
|---|---|
| Exactitude | La réponse est-elle correcte ? |
| Complétude | La réponse couvre-t-elle les points importants ? |
| Clarté | L’explication est-elle compréhensible ? |
| Profondeur | L’utilisateur comprend-il vraiment le sujet ? |
| Transfert | Peut-il appliquer la notion à un nouveau contexte ? |
| Confiance | L’utilisateur était-il sûr de lui ? |

## 9. Révision et mémoire durable

Le logiciel doit aider l’utilisateur à ne pas oublier.

La révision doit être continue, personnalisée et basée sur le niveau réel de maîtrise.

Fonctionnalités :

- rappels de révision ;
- flashcards générées ;
- questions ouvertes récurrentes ;
- mini-cas pratiques ;
- révision orale ;
- révision par schéma ;
- détection des notions fragiles ;
- historique des réponses ;
- évolution du niveau de maîtrise ;
- mode “avant examen” ;
- mode “entretien long terme”.

Une notion ne doit pas être considérée comme maîtrisée simplement parce qu’elle a été lue.

## 10. Auto-enrichissement par l’IA

L’IA doit pouvoir enrichir automatiquement les cours de manière régulière.

Elle pourra rechercher de nouvelles informations, ressources, exemples, évolutions ou bonnes pratiques pour améliorer les contenus existants.

Mais cet enrichissement doit être contrôlé et traçable.

L’utilisateur doit pouvoir identifier clairement :

- ce qui vient du cours initial ;
- ce qui vient d’un livre ou PDF importé ;
- ce qui a été proposé par l’IA ;
- ce qui a été ajouté automatiquement ;
- ce qui a été validé par l’utilisateur ;
- ce qui reste à réviser ;
- ce qui est nouveau depuis la dernière session.

L’IA doit juger la pertinence avant de proposer un ajout.

Elle doit pouvoir décider :

| Décision IA | Description |
|---|---|
| À ajouter | L’information est nouvelle, utile et pertinente pour le cours. |
| À ignorer | L’information est trop faible, peu fiable ou hors sujet. |
| Déjà étudié | L’utilisateur connaît déjà cette information ou elle existe déjà dans le cours. |
| À remplacer | Une information existante est devenue obsolète ou moins pertinente. |
| À annoter | L’information ajoute une nuance ou une mise à jour sans remplacer le contenu. |
| À proposer comme approfondissement | L’information est intéressante mais trop avancée pour le niveau actuel. |

Chaque ajout automatique doit avoir un statut.

| Statut | Description |
|---|---|
| Proposé | L’IA a trouvé une information intéressante. |
| À valider | L’utilisateur doit confirmer l’ajout. |
| Validé | L’information est intégrée au cours. |
| Rejeté | L’utilisateur refuse l’ajout. |
| À réviser | L’information ajoutée doit être étudiée par l’utilisateur. |
| Archivé | L’information est conservée mais n’est plus centrale. |

Exemple :

```txt
Cours : TypeScript
Notion : Decorators
Nouvel élément détecté : évolution de la syntaxe et du support selon les versions récentes
Décision IA : À annoter
Raison : le cours parle d’une ancienne approche, mais l’information reste utile historiquement
Action proposée : ajouter une note de modernisation + créer une question de révision
```

## 11. Annotations critiques

Le logiciel doit pouvoir signaler qu’une information est :

- ancienne ;
- partiellement vraie ;
- dépendante du contexte ;
- controversée ;
- remplacée par une meilleure pratique ;
- utile historiquement mais moins recommandée aujourd’hui.

L’IA ne doit pas modifier silencieusement le contenu important. Elle doit proposer des annotations et laisser une trace.

Exemple :

```txt
Source : Livre de programmation ancien
Passage : utilisation systématique de var en JavaScript
Annotation IA : pratique historiquement correcte, mais aujourd’hui let et const sont généralement préférés.
Type : obsolescence partielle
Action : ajouter une note moderne dans le cours JavaScript
```

## 12. Knowledge Graph et arbre de connaissance

Le système doit relier les notions entre elles.

Chaque notion peut devenir un nœud dans un graphe de connaissance.

Types de liens possibles :

| Type de lien | Exemple |
|---|---|
| Prérequis | Les types sont nécessaires avant les generics TypeScript. |
| Approfondissement | Les conditional types approfondissent les generics. |
| Alternative | Pulumi est une alternative à Terraform. |
| Contradiction | Une ancienne pratique peut être opposée à une bonne pratique moderne. |
| Exemple | Un cas pratique illustre une notion. |
| Source | Une notion vient d’un livre ou d’un PDF. |
| Révision | Une question permet de réviser une notion. |

## 13. Cartographie visuelle des connaissances

Le logiciel doit proposer une visualisation stylée des connaissances.

Deux représentations sont intéressantes :

### 13.1 Graphe de connaissance

Vue libre avec des nœuds reliés entre eux.

Utilité :

- comprendre les relations entre notions ;
- voir les dépendances ;
- repérer les trous de connaissance ;
- visualiser les sujets maîtrisés ou fragiles ;
- naviguer rapidement dans un domaine.

### 13.2 Arbre de connaissance

Vue plus structurée et gamifiée, comme un arbre de compétences.

Chaque branche représente un domaine, un parcours ou un cours.

Chaque feuille ou nœud représente une notion.

Les nœuds peuvent afficher :

- le niveau actuel ;
- le pourcentage de maîtrise ;
- la difficulté ;
- le statut de révision ;
- le nombre de questions réussies ;
- les notions prérequises ;
- les nouvelles connaissances ajoutées par l’IA.

Exemple visuel logique :

```txt
Informatique
├── Programmation
│   ├── TypeScript [Maîtrise : 62%]
│   │   ├── Types [80%]
│   │   ├── Generics [55%]
│   │   └── Decorators [25% — À revoir]
│   └── Python [40%]
└── Cloud
    ├── AWS [35%]
    │   ├── IAM [50%]
    │   ├── VPC [20% — Fragile]
    │   └── Lambda [65%]
    └── Infrastructure as Code [45%]
```

Les couleurs peuvent représenter l’état de maîtrise :

| Couleur logique | Signification |
|---|---|
| Gris | Non commencé. |
| Bleu | Découverte. |
| Jaune | Compréhension partielle. |
| Orange | Fragile ou à revoir. |
| Vert | Maîtrisé. |
| Violet | Niveau avancé / transfert. |

## 14. Gamification

La gamification doit soutenir l’apprentissage réel.

Elle ne doit pas seulement récompenser le temps passé, mais surtout la progression, la régularité et la maîtrise.

Mécaniques possibles :

- points d’expérience ;
- niveaux par domaine ;
- badges qualitatifs ;
- quêtes quotidiennes ;
- boss de chapitre ;
- streak souple ;
- carte de progression ;
- arbre de compétence ;
- objectifs personnels ;
- défis de révision ;
- mode survie mémoire.

Exemples de quêtes :

```txt
Révise 3 notions fragiles.
Réponds à 5 questions ouvertes.
Explique une notion à l’oral.
Valide un boss de chapitre.
Étudie une nouvelle notion ajoutée par l’IA.
```

## 15. Grandes épiques produit

### Épique 1 — Gestion des domaines et connaissances

Objectif : permettre à l’utilisateur de créer, organiser et naviguer dans ses connaissances.

Fonctionnalités :

- domaines par défaut ;
- domaines personnalisés ;
- cours, modules, chapitres, sections et notions ;
- tags ;
- liens entre notions ;
- cartographie de connaissance ;
- arbre de connaissance stylé ;
- couleurs de maîtrise ;
- pourcentage de maîtrise ;
- affichage du niveau actuel : débutant, intermédiaire, avancé, expert ;
- visualisation des dépendances ;
- visualisation des notions fragiles.

### Épique 2 — Import et ingestion de sources

Objectif : transformer des sources brutes en contenu pédagogique.

Sources :

- PDF ;
- livres ;
- textes ;
- pages web ;
- vidéos ;
- audios ;
- images ;
- notes personnelles.

Fonctionnalités :

- extraction du contenu ;
- détection des chapitres ;
- détection des notions ;
- résumé ;
- génération de fiches ;
- rattachement aux cours existants ;
- détection de doublons ;
- conservation du lien avec la source.

### Épique 3 — Création de cours assistée par IA

Objectif : générer un parcours pédagogique à partir d’un sujet ou d’une source.

Fonctionnalités :

- génération de plan ;
- mode 80/20 ;
- mode approfondi ;
- adaptation au niveau ;
- génération d’exemples ;
- génération d’images ;
- génération audio ;
- génération de questions ;
- génération de cas pratiques.

### Épique 4 — Expérience d’apprentissage multimodale

Objectif : apprendre via plusieurs formats.

Fonctionnalités :

- lecture ;
- audio ;
- vidéo ;
- mode livre ;
- fiches ;
- carte mentale ;
- chat ;
- oral ;
- focus mode.

### Épique 5 — Assistant IA pédagogique

Objectif : accompagner l’utilisateur dans la compréhension.

Fonctionnalités :

- chat contextualisé ;
- explication simple ;
- analogies ;
- reformulation ;
- questions de compréhension ;
- correction intelligente ;
- mode socratique ;
- mode oral ;
- mode examen oral.

### Épique 6 — Évaluation intelligente

Objectif : mesurer la compréhension et la maîtrise.

Fonctionnalités :

- QCM ;
- vrai/faux ;
- réponse courte ;
- question ouverte ;
- cas pratique ;
- exercice de code ;
- analyse d’image ou de schéma ;
- évaluation orale ;
- correction IA ;
- score de maîtrise.

### Épique 7 — Révision espacée et mémoire durable

Objectif : aider l’utilisateur à ne pas oublier.

Fonctionnalités :

- planning de révision ;
- flashcards ;
- questions ouvertes ;
- rappels ;
- détection d’oubli ;
- révision ciblée ;
- historique de maîtrise ;
- mode avant examen ;
- mode entretien long terme.

### Épique 8 — Auto-enrichissement IA

Objectif : maintenir les cours vivants et à jour.

Fonctionnalités :

- recherche régulière de nouvelles informations ;
- veille par domaine ;
- détection de nouveautés ;
- comparaison avec les connaissances existantes ;
- jugement de pertinence ;
- détection du déjà étudié ;
- proposition d’ajout ;
- ajout validable ;
- statut “nouveau à réviser” ;
- traçabilité des sources ;
- création automatique de questions liées aux ajouts.

### Épique 9 — Annotations critiques

Objectif : garder un esprit critique sur les contenus.

Fonctionnalités :

- détection d’obsolescence ;
- détection de contradiction ;
- détection de pratiques anciennes ;
- proposition de note moderne ;
- comparaison ancienne approche / nouvelle approche ;
- validation utilisateur.

### Épique 10 — Gamification et progression

Objectif : rendre l’apprentissage motivant et lisible.

Fonctionnalités :

- XP ;
- niveaux ;
- badges ;
- quêtes ;
- boss ;
- streak souple ;
- arbre de compétences ;
- progression visuelle ;
- objectifs personnels.

## 16. MVP recommandé

Le MVP doit prouver la boucle principale :

```txt
Importer une source
→ Générer un cours
→ Comprendre
→ Poser des questions
→ S’évaluer
→ Réviser
→ Voir sa progression
```

### MVP P0

- création de domaines ;
- création de cours ;
- création de chapitres ;
- création de notions ;
- import texte ou PDF ;
- génération de résumé ;
- génération de questions ;
- chat IA contextualisé ;
- évaluation simple ;
- score de maîtrise ;
- révision basique ;
- première visualisation arbre de connaissance.

### MVP P1

- mode livre ;
- annotations critiques ;
- auto-enrichissement manuel ou semi-automatique ;
- fiches de révision ;
- questions ouvertes corrigées par IA ;
- cartes de connaissance ;
- gamification simple.

### MVP P2

- auto-enrichissement régulier ;
- recherche web contrôlée ;
- oral IA ;
- audio du cours ;
- images générées ;
- graphe de connaissance avancé ;
- boss de chapitre ;
- applications desktop.

## 17. Questions produit à approfondir

- Comment calculer exactement le score de maîtrise ?
- Comment distinguer “lu”, “compris”, “appliqué” et “maîtrisé” ?
- Quelle fréquence pour l’auto-enrichissement IA ?
- Quels ajouts doivent être automatiques et lesquels doivent demander validation ?
- Comment éviter que l’IA ajoute trop de bruit ?
- Comment visualiser clairement les connaissances sans rendre l’interface complexe ?
- Comment gérer les sources contradictoires ?
- Comment adapter le logiciel à des domaines très différents comme les langues, les maths ou le développement ?

## 18. Synthèse

Knowledge doit devenir un système d’apprentissage vivant.

L’utilisateur ne se contente pas de stocker des notes : il construit une mémoire active.

Le logiciel doit l’aider à :

- comprendre plus vite ;
- organiser ses connaissances ;
- apprendre avec plusieurs formats ;
- se tester intelligemment ;
- réviser au bon moment ;
- visualiser sa progression ;
- intégrer de nouvelles connaissances ;
- ne pas oublier les concepts importants.

Phrase produit possible :

> Knowledge transforme n’importe quelle source en parcours d’apprentissage structuré, interactif, révisable et vivant.