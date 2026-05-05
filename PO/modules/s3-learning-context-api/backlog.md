# S3 — Learning Context API

## Objectif

Produire un résultat pédagogique contextualisé à partir d’un contenu préparé, d’une analyse sémantique agnostique et d’un contexte applicatif.

## Positionnement

S3 est le module d’intelligence pédagogique contextualisée. Il reçoit les résultats de S1 et S2 ainsi qu’un contexte fourni par l’application consommatrice : niveau cible, objectifs, cours existants, notions existantes, tags existants, progression ou contraintes. Il retourne des propositions pédagogiques prêtes à afficher.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Contextualisation pédagogique | Interpréter les éléments S2 par rapport à un contexte d’apprentissage. |
| Planification | Produire un plan pédagogique progressif. |
| Sélection de notions | Retenir les notions importantes à apprendre, réviser ou intégrer. |
| Rapprochement avec l’existant | Qualifier une notion comme nouvelle, proche, déjà présente, maîtrisée, fragile ou incertaine selon le contexte fourni. |
| Rattachement proposé | Proposer un emplacement dans une structure existante. |
| Génération | Produire leçons, explications, exemples, analogies, fiches et flashcards. |
| Évaluation | Générer des questions et critères de correction. |
| Correction | Évaluer une réponse libre et fournir un feedback pédagogique. |
| Tutorat | Répondre à une question en utilisant le contexte fourni. |
| Traçabilité | Conserver les références source fournies par S1 et S2. |

## Hors responsabilité

| Élément | Module concerné |
|---|---|
| Extraction brute d’une source | S1 |
| Résumé agnostique et concepts candidats | S2 |
| Stockage dans Knowledge | Knowledge |
| Validation utilisateur | Knowledge |
| Modification, masquage ou suppression | Knowledge |
| Calcul officiel de maîtrise | Knowledge ou module dédié futur |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S3-F1 | Générer un plan pédagogique depuis un sujet | P0 | À réaliser |
| S3-F2 | Générer un plan pédagogique depuis sources et analyse S2 | P0 | À réaliser |
| S3-F3 | Retenir les notions importantes dans un contexte d’apprentissage | P0 | À réaliser |
| S3-F4 | Qualifier les notions par rapport à l’existant fourni | P0 | À réaliser |
| S3-F5 | Proposer des rattachements dans une structure existante | P1 | À réaliser |
| S3-F6 | Générer une leçon structurée | P0 | À réaliser |
| S3-F7 | Générer une version compréhension initiale | P0 | À réaliser |
| S3-F8 | Générer une version 80/20 | P0 | À réaliser |
| S3-F9 | Générer exemples, analogies et cas pratiques | P0 | À réaliser |
| S3-F10 | Générer fiches et flashcards | P1 | À réaliser |
| S3-F11 | Générer questions d’évaluation | P0 | À réaliser |
| S3-F12 | Corriger une réponse libre | P0 | À réaliser |
| S3-F13 | Répondre comme tuteur contextualisé | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S3-E1 | Planification pédagogique contextualisée | Produire un plan depuis un sujet, des sources ou une analyse S2. |
| S3-E2 | Notions et rattachements contextualisés | Qualifier les notions et proposer leur place dans une structure existante. |
| S3-E3 | Génération de contenu d’apprentissage | Produire leçons, explications, exemples, fiches et flashcards. |
| S3-E4 | Évaluation et correction | Générer des évaluations et corriger les réponses libres. |
| S3-E5 | Tuteur contextualisé | Répondre aux questions en utilisant un contexte pédagogique fourni. |

## Contrat API principal

```ts
POST /learning/contextualize
{
  task:
    | "learning_plan"
    | "important_notions"
    | "attachment_proposals"
    | "lesson_content"
    | "summary_sheet"
    | "flashcards"
    | "quiz"
    | "grade_answer"
    | "tutor_answer",
  input: {
    topic?: string,
    preparedDocument?: {
      documentId: string,
      text?: string,
      blocks?: Array<object>,
      visibleStructure?: Array<object>,
      metadata?: object
    },
    semanticAnalysis?: {
      summary?: object,
      keyIdeas?: Array<object>,
      conceptCandidates?: Array<object>,
      definitions?: Array<object>,
      examples?: Array<object>,
      tagCandidates?: Array<object>,
      simpleLinkCandidates?: Array<object>
    },
    question?: string,
    userAnswer?: string
  },
  learningContext?: {
    targetLevel?: "beginner" | "intermediate" | "advanced" | "expert",
    mode?: "initial_understanding" | "80_20" | "deep",
    language?: string,
    objective?: string,
    existingCourses?: Array<object>,
    existingNotions?: Array<object>,
    existingTags?: Array<object>,
    userMastery?: Array<object>,
    weakNotions?: Array<object>
  }
}
```

## Sortie attendue

```ts
{
  result:
    | {
        kind: "learning_plan",
        title: string,
        modules: Array<object>,
        sourceRefs?: object[]
      }
    | {
        kind: "important_notions",
        notions: Array<{
          label: string,
          description?: string,
          status?: "new" | "close" | "already_present" | "mastered" | "weak" | "uncertain",
          closeTo?: Array<object>,
          sourceRefs?: object[],
          justification?: string
        }>
      }
    | {
        kind: "attachment_proposals",
        proposals: Array<{
          notionLabel: string,
          target?: object,
          type: "create" | "attach_to_existing" | "reinforce_existing" | "uncertain",
          justification?: string,
          sourceRefs?: object[]
        }>
      }
    | {
        kind: "lesson_content",
        content: string,
        examples?: string[],
        sourceRefs?: object[]
      }
    | {
        kind: "flashcards",
        cards: Array<{ question: string; expectedAnswer: string; sourceRefs?: object[] }>
      }
    | {
        kind: "quiz",
        questions: Array<object>
      }
    | {
        kind: "grade_answer",
        score: number,
        correctPoints: string[],
        missingPoints: string[],
        errors: string[],
        feedback: string,
        betterAnswer?: string
      }
    | {
        kind: "tutor_answer",
        answer: string,
        suggestedFollowups?: string[]
      },
  aiOnlyParts?: Array<{ description: string }>
}
```

## User stories détaillées

## S3-E1 — Planification pédagogique contextualisée

### S3-E1-US1 — Générer un plan depuis un sujet

En tant que consommateur d’API, je veux envoyer un sujet et un contexte d’apprentissage afin de recevoir une structure pédagogique progressive.

**Critères d’acceptation**

- Le plan respecte le niveau cible.
- Le plan peut être généré sans source.
- Le plan indique les parties qui reposent sur une connaissance IA non sourcée.

### S3-E1-US2 — Générer un plan depuis sources et analyse S2

En tant que consommateur d’API, je veux fournir un document préparé et une analyse sémantique afin de recevoir un plan pédagogique cohérent.

**Critères d’acceptation**

- Le plan utilise les idées clés et concepts candidats fournis.
- Le plan conserve les références source disponibles.
- Le plan tient compte des notions ou cours existants fournis dans le contexte.

## S3-E2 — Notions et rattachements contextualisés

### S3-E2-US1 — Retenir les notions importantes

En tant que consommateur d’API, je veux recevoir les notions importantes pour un objectif d’apprentissage donné.

**Critères d’acceptation**

- Les notions retenues proviennent des concepts candidats ou du contexte fourni.
- Chaque notion contient une justification quand elle est disponible.
- Chaque notion conserve les références source disponibles.

### S3-E2-US2 — Qualifier les notions par rapport à l’existant

En tant que consommateur d’API, je veux savoir si une notion est nouvelle, proche, déjà présente, maîtrisée, fragile ou incertaine.

**Critères d’acceptation**

- Une qualification utilise les cours, notions ou maîtrises fournis dans le contexte.
- Une notion proche indique les éléments existants concernés quand ils existent.
- Une qualification contient une justification lisible quand elle est disponible.

### S3-E2-US3 — Proposer un rattachement

En tant que consommateur d’API, je veux recevoir des emplacements proposés pour ajouter, rapprocher ou renforcer des notions.

**Critères d’acceptation**

- Une proposition indique la notion concernée.
- Une proposition indique la cible quand elle existe.
- Une proposition indique le type d’action proposée.
- Une proposition conserve les références source disponibles.

## S3-E3 — Génération de contenu d’apprentissage

### S3-E3-US1 — Générer une leçon structurée

En tant que consommateur d’API, je veux générer une leçon depuis un sujet, une notion ou une analyse S2.

**Critères d’acceptation**

- Le contenu est adapté au niveau cible.
- Le contenu est structuré de manière lisible.
- Les exemples sont concrets.
- Les références source sont conservées quand elles existent.

### S3-E3-US2 — Générer fiches et flashcards

En tant que consommateur d’API, je veux générer des fiches ou flashcards depuis un contexte pédagogique.

**Critères d’acceptation**

- Chaque fiche ou flashcard porte sur une notion identifiable.
- Les réponses attendues sont concrètes.
- Les références source sont conservées quand elles existent.

## S3-E4 — Évaluation et correction

### S3-E4-US1 — Générer une évaluation

En tant que consommateur d’API, je veux générer des questions depuis une notion, une leçon ou un contexte d’apprentissage.

**Critères d’acceptation**

- Les questions couvrent les notions demandées.
- Les réponses attendues ou critères de correction sont disponibles.
- Le niveau de difficulté respecte le contexte fourni.

### S3-E4-US2 — Corriger une réponse libre

En tant que consommateur d’API, je veux corriger une réponse libre afin de fournir un retour pédagogique.

**Critères d’acceptation**

- La correction distingue points corrects, manques et erreurs.
- Le feedback est lisible par l’apprenant.
- Une meilleure réponse peut être proposée.

## S3-E5 — Tuteur contextualisé

### S3-E5-US1 — Répondre à une question contextualisée

En tant que consommateur d’API, je veux obtenir une réponse de tuteur fondée sur le contexte fourni.

**Critères d’acceptation**

- La réponse utilise le contexte pédagogique disponible.
- La réponse respecte le niveau cible.
- La réponse peut proposer des suites utiles.
