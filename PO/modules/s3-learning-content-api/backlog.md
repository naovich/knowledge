# S3 — Learning Content API

## Objectif

Générer et corriger du contenu pédagogique réutilisable dans plusieurs applications d'apprentissage.

## Positionnement

S3 est un module de génération pédagogique. Il transforme un sujet, un texte ou un corpus préparé en plan pédagogique, leçon, fiche, flashcard, évaluation, correction ou réponse de tuteur.

## Vocabulaire autonome

| Terme | Définition |
|---|---|
| Plan pédagogique | Structure proposée pour apprendre un sujet progressivement. |
| Module | Grande partie d'un plan pédagogique regroupant plusieurs chapitres. |
| Chapitre | Partie pédagogique d'un module regroupant plusieurs sections. |
| Section | Sous-partie d'un chapitre regroupant des unités pédagogiques. |
| Unité pédagogique | Élément minimal à apprendre, expliquer, évaluer ou réviser. |
| Étiquette | Libellé proposé pour classer ou retrouver un contenu. |
| Lien simple | Relation non typée entre deux unités pédagogiques, sans notion de prérequis ou de dépendance forte. |

## Responsabilités

| Responsabilité | Description |
|---|---|
| Planification | Produire une structure pédagogique progressive depuis un sujet ou corpus. |
| Génération | Produire leçons, explications, exemples, analogies, fiches et flashcards. |
| Évaluation | Générer des questions et critères de correction. |
| Correction | Évaluer une réponse libre et fournir un feedback pédagogique. |
| Tutorat | Répondre à une question en utilisant le contexte fourni. |
| Traçabilité | Conserver les références source fournies en entrée dans les sorties générées. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S3-F1 | Générer un plan pédagogique depuis un sujet | P0 | À réaliser |
| S3-F2 | Générer un plan pédagogique depuis un corpus de sources | P0 | À réaliser |
| S3-F3 | Générer une leçon structurée | P0 | À réaliser |
| S3-F4 | Générer une version compréhension initiale | P0 | À réaliser |
| S3-F5 | Générer une version 80/20 | P0 | À réaliser |
| S3-F6 | Générer exemples, analogies et cas pratiques | P0 | À réaliser |
| S3-F7 | Générer fiches et flashcards | P1 | À réaliser |
| S3-F8 | Générer questions d'évaluation | P0 | À réaliser |
| S3-F9 | Corriger une réponse libre | P0 | À réaliser |
| S3-F10 | Répondre comme tuteur contextualisé | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S3-E1 | Planification pédagogique | Produire un plan pédagogique clair depuis un sujet ou des sources. |
| S3-E2 | Génération de contenu d'apprentissage | Produire leçons, explications, exemples, fiches et flashcards. |
| S3-E3 | Évaluation et correction | Générer des évaluations et corriger les réponses libres. |
| S3-E4 | Tuteur contextualisé | Répondre aux questions en utilisant un contexte pédagogique fourni. |

---

## User stories détaillées

## S3-E1 — Planification pédagogique

### Objectif

Créer un plan pédagogique exploitable par une application d'apprentissage.

### User stories

#### S3-E1-US1 — Générer un plan depuis un sujet

En tant que consommateur d'API, je veux envoyer un sujet afin de recevoir une structure pédagogique progressive.

**Entrée**

```ts
{
  task: "learning_plan",
  input: { topic: string },
  pedagogy: {
    targetLevel: "beginner" | "intermediate" | "advanced" | "expert",
    mode?: "initial_understanding" | "80_20" | "deep",
    language?: string,
    objective?: string
  }
}
```

**Sortie**

```ts
{
  result: {
    kind: "learning_plan",
    title: string,
    modules: Array<{
      title: string,
      chapters: Array<{
        title: string,
        sections: Array<{
          title: string,
          learningUnits: Array<{ label: string; description: string }>
        }>
      }>
    }>
  }
}
```

**Règles**

- Le plan doit être pédagogique, pas seulement documentaire.
- Le plan doit respecter le niveau cible.
- Le plan doit éviter les prérequis implicites en mode `initial_understanding`.
- La sortie est un objet de proposition pédagogique structuré.

**Critères d'acceptation**

- Le plan contient au moins un module.
- Les `learningUnits` sont formulées comme unités apprenables.
- Le niveau cible influence la profondeur du plan.
- La réponse peut être affichée à l'utilisateur pour validation.

---

#### S3-E1-US2 — Générer un plan depuis plusieurs sources

En tant que consommateur d'API, je veux fournir plusieurs sources préparées afin de recevoir un plan pédagogique cohérent.

**Entrée**

```ts
{
  task: "learning_plan",
  input: {
    document: {
      documentId: string,
      summary?: string,
      outline?: object[],
      keyIdeas?: object[]
    }
  },
  context?: {
    sourceRefs?: object[],
    knownLearningUnits?: string[]
  }
}
```

**Règles**

- Les sources sont combinées au lieu d'être concaténées mécaniquement.
- Les parties qui reposent sur une connaissance IA sans source sont signalées.
- Les références source fournies en entrée sont conservées.

**Critères d'acceptation**

- Le plan final ne duplique pas les mêmes sujets issus de plusieurs sources.
- Les sections importantes provenant de sources différentes sont regroupées de manière cohérente.
- Les `sourceRefs` sont conservées quand elles existent.
- Une partie non sourcée est signalée dans `aiOnlyParts`.

---

#### S3-E1-US3 — Proposer des étiquettes et liens simples

En tant que consommateur d'API, je veux recevoir des étiquettes et liens simples pour faciliter l'organisation du futur contenu pédagogique.

**Sortie attendue**

```ts
{
  suggestedLabels?: Array<{ label: string; reason: string }>,
  simpleLinks?: Array<{ fromLabel: string; toLabel: string; reason?: string }>
}
```

**Règles**

- Les étiquettes sont retournées comme suggestions.
- Les liens simples sont non typés.
- Chaque suggestion contient une raison compréhensible.

**Critères d'acceptation**

- Chaque étiquette proposée a une raison.
- Les étiquettes ne modifient pas la hiérarchie pédagogique.
- Les liens simples ne sont pas présentés comme prérequis ou relations typées.

---

## S3-E2 — Génération de contenu d'apprentissage

### Objectif

Produire des contenus pédagogiques utilisables : leçon, explication, version 80/20, exemple, analogie, cas pratique, fiche ou flashcard.

### User stories

#### S3-E2-US1 — Générer une leçon structurée

En tant que consommateur d'API, je veux générer une leçon depuis un sujet, une unité pédagogique ou un texte afin d'obtenir un contenu d'apprentissage lisible.

**Entrée**

```ts
{
  task: "lesson_content",
  input: { topic?: string; text?: string },
  pedagogy: { targetLevel?: string; mode?: "initial_understanding" | "80_20" | "deep"; language?: string },
  context?: { sourceRefs?: object[] }
}
```

**Sortie**

```ts
{
  result: {
    kind: "lesson_content",
    content: string,
    examples?: string[],
    sourceRefs?: object[]
  },
  aiOnlyParts?: Array<{ description: string }>
}
```

**Règles**

- Le contenu doit être adapté au niveau cible.
- Le contenu doit être structuré avec des titres ou sections lisibles.
- Les exemples doivent être concrets.
- Les parties sans source doivent être identifiées si la demande repose sur des sources.

**Critères d'acceptation**

- La leçon est compréhensible seule.
- Le mode choisi influence la densité et la profondeur.
- Les références source sont conservées quand elles sont fournies.

---

#### S3-E2-US2 — Générer une version 80/20

En tant que consommateur d'API, je veux générer une version 80/20 afin de présenter l'essentiel rapidement.

**Règles**

- La version 80/20 distingue `essentiel`, `utile` et `approfondissement`.
- Elle ne doit pas supprimer une information nécessaire à la compréhension.
- Elle doit être plus courte qu'une version approfondie.

**Sortie attendue**

```ts
{
  result: {
    kind: "lesson_content",
    content: string,
    sections: [
      { title: "Essentiel", content: string },
      { title: "Utile", content: string },
      { title: "Approfondissement", content: string }
    ]
  }
}
```

**Critères d'acceptation**

- Les éléments essentiels sont identifiés.
- Les détails avancés ne sont pas mélangés avec l'essentiel.
- La sortie peut servir à générer une évaluation rapide.

---

#### S3-E2-US3 — Générer fiches et flashcards

En tant que consommateur d'API, je veux générer des supports courts de révision afin d'aider l'utilisateur à retenir.

**Définitions**

| Terme | Définition |
|---|---|
| Fiche | Synthèse structurée destinée à la révision. |
| Flashcard | Objet d'apprentissage contenant une question et une réponse attendue. |

**Entrée**

```ts
{
  task: "summary_sheet" | "flashcards",
  input: { text?: string; topic?: string },
  pedagogy?: { targetLevel?: string; language?: string }
}
```

**Sortie**

```ts
{
  result:
    | { kind: "summary_sheet"; content: string }
    | { kind: "flashcards"; cards: Array<{ question: string; expectedAnswer: string }> }
}
```

**Règles**

- Une flashcard doit poser une question vérifiable.
- Une flashcard ne doit pas contenir plusieurs questions différentes.
- Une fiche est retournée dans un format éditable.
- Une flashcard contient uniquement le contenu nécessaire à l'interrogation : question, réponse attendue et références éventuelles.

**Critères d'acceptation**

- Les flashcards ont une réponse attendue claire.
- Les fiches évitent les formulations vagues.
- Les supports générés sont structurés pour pouvoir être rejetés, modifiés ou stockés par le système consommateur.

---

## S3-E3 — Évaluation et correction

### Objectif

Générer des questions d'évaluation et corriger des réponses libres sans gérer la progression utilisateur.

### User stories

#### S3-E3-US1 — Générer une évaluation

En tant que consommateur d'API, je veux générer une évaluation depuis un contenu afin de tester la compréhension.

**Entrée**

```ts
{
  task: "quiz",
  input: { text?: string; topic?: string },
  pedagogy?: { targetLevel?: string; language?: string },
  options?: {
    types?: Array<"mcq" | "true_false" | "short_answer" | "open" | "case_study">,
    count?: number,
    difficulty?: "easy" | "medium" | "hard"
  }
}
```

**Sortie**

```ts
{
  result: {
    kind: "quiz",
    questions: Array<object>
  }
}
```

**Règles**

- Les questions doivent être liées au contenu fourni.
- Les questions ouvertes doivent inclure des critères de correction.
- Un QCM doit avoir une seule bonne réponse sauf si le type précise choix multiples.
- Un cas pratique doit inclure un scénario et des attendus.

**Critères d'acceptation**

- Le nombre demandé est respecté quand le contenu le permet.
- Les questions couvrent les unités pédagogiques ou idées principales.
- Les réponses attendues sont présentes pour correction.

---

#### S3-E3-US2 — Corriger une réponse libre

En tant que consommateur d'API, je veux envoyer une réponse utilisateur afin de savoir ce qui est correct, manquant ou faux.

**Entrée**

```ts
{
  task: "grade_answer",
  input: {
    question: string,
    userAnswer: string,
    expectedAnswer?: string
  },
  context?: {
    sourceRefs?: object[],
    targetLevel?: string
  }
}
```

**Sortie**

```ts
{
  result: {
    kind: "grade_answer",
    score: number,
    correctPoints: string[],
    missingPoints: string[],
    errors: string[],
    feedback: string,
    betterAnswer?: string
  }
}
```

**Règles**

- Le score doit être compris entre 0 et 1.
- La correction doit évaluer le sens, pas seulement les mots exacts.
- Les erreurs doivent être séparées des manques.
- La correction retourne un score et un feedback, sans effet de bord.

**Critères d'acceptation**

- Une réponse partiellement correcte reçoit un feedback nuancé.
- Les points corrects sont explicités.
- Les manques sont actionnables.
- Le score est exploitable par un système de progression ou d'analyse.

---

## S3-E4 — Tuteur contextualisé

### Objectif

Répondre à une question utilisateur en utilisant le contexte fourni dans la requête.

### User stories

#### S3-E4-US1 — Répondre à une question contextualisée

En tant que consommateur d'API, je veux envoyer une question et un contexte afin de recevoir une réponse pédagogique.

**Entrée**

```ts
{
  task: "tutor_answer",
  input: { question: string },
  context: {
    learningContextTitle?: string,
    learningUnitTitle?: string,
    sourceRefs?: object[],
    knownNotions?: string[],
    weakNotions?: string[]
  },
  pedagogy?: { targetLevel?: string; language?: string }
}
```

**Sortie**

```ts
{
  result: {
    kind: "tutor_answer",
    answer: string,
    suggestedFollowups?: string[]
  },
  sourceRefs?: object[]
}
```

**Règles**

- La réponse utilise le contexte fourni.
- Si le contexte est insuffisant, la réponse le signale au lieu d'inventer une source.
- La réponse peut proposer des questions de suivi.
- La réponse contient uniquement le tour généré, ses références et ses suggestions de suivi.

**Critères d'acceptation**

- La réponse cite les sources fournies quand elles existent.
- La réponse est adaptée au niveau cible.
- Une absence de contexte source est visible si la réponse repose sur connaissance IA.

---

#### S3-E4-US2 — Reformuler ou simplifier une explication

En tant que consommateur d'API, je veux demander une reformulation afin d'adapter une réponse au niveau de l'utilisateur.

**Règles**

- Une simplification ne doit pas changer le sens.
- Une reformulation avancée peut ajouter du vocabulaire technique, mais doit rester claire.
- Les analogies doivent être explicitement présentées comme analogies.

**Critères d'acceptation**

- Une réponse plus simple peut être produite.
- Une réponse plus avancée peut être produite.
- Une analogie concrète peut être fournie.
