# Knowledge — Modules techniques réutilisables

Ce document identifie les rares modules du backlog qui méritent réellement d'être extraits de l'application Knowledge sous forme d'API réutilisables.

Les backlogs PO détaillés de ces modules sont disponibles dans `PO/modules/`.

Conclusion corrigée : il ne faut pas découper le produit en 20 ou 30 microservices. La bonne cible est plutôt :

- **3 services utiles au démarrage** ;
- **5 services maximum à terme** ;
- tout le reste doit rester dans l'application Knowledge, dans son backend ou son BFF.

Un service est extractible seulement s'il respecte ces critères :

- il peut être utilisé tel quel par une autre application ;
- il a des entrées/sorties stables ;
- il ne dépend pas fortement de l'UX Knowledge ;
- il évite de réimplémenter une capacité lourde ou spécialisée ;
- il ne doit pas être une simple table métier ou un CRUD interne.

---

## Catalogue synthétique

| # | Service | Statut | Niveau | Épiques sources |
|---|---|---|---|---|
| S1 | Document Intelligence API | À extraire en priorité | Générique | E2, E11 |
| S2 | Semantic Index API | À extraire en priorité | Générique | E2, E8, E1 tags |
| S3 | Learning Content API | À extraire en priorité | Pédagogique | E3, E5, E6, E7 |
| S4 | Research & Critique API | À extraire plus tard | Générique | E8, E9 |
| S5 | Media Generation API | Optionnel / extension | Générique | E3-F10, E3-F11, E3-F12 |

Ces cinq services sont un plafond, pas une obligation. Une première version crédible peut commencer avec **S1 + S2 + S3** seulement.

---

## Ce qui doit rester dans l'application Knowledge

Les éléments ci-dessous ne doivent pas devenir des microservices au début. Ils sont trop liés au produit, à l'UX ou aux données utilisateur.

| Domaine | Pourquoi ça reste dans l'app |
|---|---|
| Domaines, cours, modules, chapitres, sections, notions | C'est le modèle métier central de Knowledge. Il doit rester dans la base applicative. |
| Tags stockés, fusion de tags, historique de fusion | La suggestion peut venir de S2, mais la décision et le stockage restent dans Knowledge. |
| Arbre de progression | C'est une vue du modèle Knowledge, pas un service indépendant. |
| Maîtrise, score, progression | Peut être une librairie interne au début. Pas besoin d'un microservice tant que Knowledge est la seule app consommatrice. |
| Révision espacée | Même logique : utile mais simple à garder dans le backend tant qu'il n'y a pas plusieurs apps. |
| Notes, fiches validées, annotations personnelles | Données utilisateur Knowledge. |
| Knowledge Graph | À garder dans Knowledge au départ. Il deviendra extractible seulement si plusieurs apps doivent l'utiliser. |
| Workspace, tableau de bord, préférences d'apprentissage | Spécifique à l'expérience Knowledge. |
| Auth, abonnement, RGPD, notifications | SaaS classique : utiliser des providers ou l'implémenter dans le backend, sans en faire une brique différenciante. |
| Gamification, XP, pièces, boutique | Trop spécifique à l'expérience produit. |

Règle importante : les services externes peuvent **proposer**, **analyser** ou **générer**. L'application Knowledge reste responsable de **stocker**, **valider**, **modifier**, **masquer**, **supprimer** et **afficher**.

---

## S1 — Document Intelligence API

**Rôle**

Transformer une source brute en contenu exploitable.

C'est le service le plus évident à extraire, car il peut servir dans beaucoup d'autres applications : RAG, GED, outil de formation, analyse documentaire, résumé de documents, import de livres.

**Périmètre**

- Importer ou recevoir une source.
- Extraire le texte exploitable.
- Extraire les métadonnées.
- Détecter la structure documentaire.
- Générer un résumé.
- Générer un plan documentaire.
- Extraire les passages citables.
- Gérer PDF, DOC, DOCX, texte, HTML, page web, audio, vidéo, image ou livre.

**Hors périmètre**

- Créer un cours Knowledge.
- Écrire dans la base Knowledge.
- Décider quoi apprendre.
- Calculer la maîtrise utilisateur.

**Entrées (`POST /document/analyze`)**

```ts
{
  source:
    | { kind: "file"; bytes: Base64; mimeType: string; filename: string }
    | { kind: "url"; url: string }
    | { kind: "text"; text: string; title?: string },
  options?: {
    language?: string,
    extractText?: boolean,
    extractStructure?: boolean,
    summarize?: boolean,
    generateOutline?: boolean,
    extractKeyIdeas?: boolean,
    preserveSourceRefs?: boolean
  }
}
```

**Sorties**

```ts
{
  documentId: string,
  sourceType: "pdf" | "doc" | "docx" | "web" | "text" | "audio" | "video" | "image" | "book",
  metadata: {
    title?: string,
    author?: string,
    language?: string,
    pageCount?: number,
    durationSec?: number,
    wordCount?: number
  },
  text?: string,
  blocks?: Array<{
    blockId: string,
    kind: "heading" | "paragraph" | "list" | "table" | "image" | "transcript",
    text: string,
    page?: number,
    timeRange?: { startSec: number; endSec: number },
    offset?: { start: number; end: number }
  }>,
  summary?: {
    short: string,
    keyPoints: string[]
  },
  outline?: Array<{
    title: string,
    level: number,
    blockIds: string[]
  }>,
  keyIdeas?: Array<{
    label: string,
    description: string,
    sourceRefs: Array<{ blockId: string }>
  }>,
  warnings: string[]
}
```

**Exemple Knowledge**

L'utilisateur importe un PDF. Knowledge appelle S1 et reçoit :

- texte extrait ;
- résumé ;
- plan du document ;
- idées clés ;
- références précises vers les pages ou passages.

Knowledge peut ensuite demander à S3 de transformer ce résultat en plan de cours.

**Réutilisation hors Knowledge**

- résumé automatique de rapports ;
- import documentaire pour RAG ;
- analyse de livres ;
- extraction de plans depuis PDF ;
- indexation de contrats ou documents internes.

---

## S2 — Semantic Index API

**Rôle**

Indexer, rechercher et comparer du contenu par le sens.

Ce service est utile tel quel dès qu'une application doit détecter des doublons, retrouver du contenu proche, éviter de recréer une information existante ou désambiguïser des libellés.

**Périmètre**

- Indexation de textes ou objets.
- Recherche sémantique.
- Comparaison de deux contenus.
- Détection de doublons.
- Détection de contenu déjà étudié.
- Aide à la désambiguïsation de tags homonymes.

**Hors périmètre**

- Stocker les tags Knowledge.
- Fusionner réellement deux tags.
- Modifier un cours.
- Décider seul d'intégrer une connaissance.

**Entrées**

```ts
POST /semantic/index
{
  corpusId: string,
  items: Array<{
    id: string,
    text: string,
    metadata?: object
  }>
}

POST /semantic/search
{
  corpusId: string,
  query: string,
  topK?: number,
  threshold?: number
}

POST /semantic/compare
{
  a: { text: string },
  b: { text: string },
  mode?: "strict" | "loose"
}

POST /semantic/resolve-label
{
  label: string,
  candidates: Array<{ id: string; label: string; description?: string; context?: string }>,
  context?: string
}
```

**Sorties**

```ts
{
  matches?: Array<{
    id: string,
    score: number,
    metadata?: object
  }>,
  comparison?: {
    score: number,
    verdict: "equivalent" | "close" | "different",
    sharedConcepts: string[]
  },
  labelResolution?: {
    decision: "reuse" | "create_new" | "ambiguous",
    candidateId?: string,
    confidence: number,
    reason: string
  }
}
```

**Exemple Knowledge**

L'IA veut ajouter un tag `Python`.

Knowledge appelle S2 avec :

- le libellé `Python` ;
- les tags existants ;
- le contexte du cours.

S2 répond :

- réutiliser le tag `Python` du domaine programmation ;
- ou créer un nouveau tag contextualisé ;
- ou signaler une ambiguïté.

La fusion, si elle existe, reste décidée et tracée dans Knowledge.

**Réutilisation hors Knowledge**

- moteur de recherche sémantique ;
- déduplication de documents ;
- RAG ;
- matching de FAQ ;
- détection d'informations proches dans un CRM ou CMS.

---

## S3 — Learning Content API

**Rôle**

Produire du contenu pédagogique réutilisable dans n'importe quelle application d'apprentissage.

C'est le service qui transforme un sujet, un document ou un corpus en plan de cours, explication, quiz, fiche ou correction.

**Périmètre**

- Générer un plan de cours.
- Générer un contenu pédagogique adapté à un niveau.
- Générer une version 80/20.
- Générer des exemples, analogies, cas pratiques.
- Générer des fiches ou flashcards.
- Générer des questions d'évaluation.
- Corriger une réponse libre.
- Répondre comme tuteur contextualisé.

**Hors périmètre**

- Stocker le cours dans Knowledge.
- Gérer la progression utilisateur.
- Planifier les révisions.
- Gérer l'interface de chat.
- Notifier l'utilisateur.

**Entrées (`POST /learning/generate`)**

```ts
{
  task:
    | "course_plan"
    | "lesson_content"
    | "summary_sheet"
    | "flashcards"
    | "quiz"
    | "grade_answer"
    | "tutor_answer",
  input: {
    topic?: string,
    text?: string,
    document?: {
      documentId: string,
      summary?: string,
      outline?: object[],
      keyIdeas?: object[]
    },
    question?: string,
    userAnswer?: string
  },
  pedagogy?: {
    targetLevel?: "beginner" | "intermediate" | "advanced" | "expert",
    mode?: "initial_understanding" | "80_20" | "deep",
    language?: string,
    objective?: string
  },
  context?: {
    knownNotions?: string[],
    weakNotions?: string[],
    sourceRefs?: object[]
  }
}
```

**Sorties**

```ts
{
  result:
    | {
        kind: "course_plan",
        title: string,
        modules: Array<{
          title: string,
          chapters: Array<{
            title: string,
            sections: Array<{
              title: string,
              notions: Array<{ label: string; description: string }>
            }>
          }>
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
        cards: Array<{ question: string; expectedAnswer: string }>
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
  sourceRefs?: object[],
  aiOnlyParts?: Array<{ description: string }>
}
```

**Exemple Knowledge**

Knowledge appelle S3 avec le résultat de S1 :

- résumé du document ;
- plan documentaire ;
- idées clés ;
- niveau cible.

S3 retourne un plan de cours structuré. Knowledge décide ensuite si l'utilisateur le valide, le modifie ou l'intègre automatiquement.

**Réutilisation hors Knowledge**

- LMS ;
- générateur de formations ;
- app de préparation d'examen ;
- outil auteur ;
- tuteur IA spécialisé.

---

## S4 — Research & Critique API

**Rôle**

Rechercher des informations externes, vérifier la fraîcheur d'un contenu et signaler obsolescence, contradiction ou nuance.

Ce service n'est pas nécessaire au tout début, mais il devient utile quand Knowledge doit approfondir ou maintenir les cours à jour.

**Périmètre**

- Recherche web ciblée.
- Qualification des sources.
- Détection d'informations récentes.
- Détection d'obsolescence.
- Détection de contradiction.
- Proposition d'annotation critique.
- Proposition d'enrichissement.

**Hors périmètre**

- Ajouter automatiquement dans Knowledge sans règle applicative.
- Remplacer une notion existante.
- Gérer le statut final des annotations.
- Décider du mode validation manuelle ou automatique.

**Entrées (`POST /research/analyze`)**

```ts
{
  target: {
    text?: string,
    topic?: string,
    sourceRefs?: object[]
  },
  intent: "deepen" | "check_freshness" | "find_updates" | "detect_contradictions",
  filters?: {
    after?: string,
    language?: string,
    allowedDomains?: string[],
    deniedDomains?: string[]
  },
  context?: {
    domain?: string,
    targetLevel?: string,
    knownContent?: string[]
  }
}
```

**Sorties**

```ts
{
  findings: Array<{
    decision: "add" | "ignore" | "already_known" | "replace" | "annotate" | "deepen",
    title: string,
    content: string,
    reason: string,
    confidence: number,
    sources: Array<{
      url: string,
      title?: string,
      publishedAt?: string,
      excerpt?: string,
      reliabilityHint?: number
    }>
  }>
}
```

**Exemple Knowledge**

Un cours généré depuis un vieux PDF parle d'une pratique technique potentiellement dépassée.

Knowledge appelle S4. S4 retourne :

- une information plus récente ;
- les sources ;
- une recommandation `annotate` ou `replace`.

Knowledge transforme ensuite ce résultat en annotation critique ou proposition d'ajout.

**Réutilisation hors Knowledge**

- veille technique ;
- audit de documentation ;
- fact-checking ;
- mise à jour de supports de formation ;
- base de connaissances d'entreprise.

---

## S5 — Media Generation API

**Rôle**

Transformer un contenu pédagogique ou documentaire en audio, visuel ou vidéo simple.

Ce service est optionnel. Il ne doit pas être extrait tant que les modes audio/vidéo ne sont pas prioritaires.

**Périmètre**

- Génération audio à partir d'un texte.
- Génération de visuels pédagogiques simples.
- Génération de vidéo simple composée de texte, images et voix off.
- Retour d'assets utilisables par plusieurs applications.

**Hors périmètre**

- Lecteur audio/vidéo Knowledge.
- UX d'apprentissage.
- Stockage métier des cours.
- Montage vidéo avancé, avatar ou studio complet.

**Entrées (`POST /media/generate`)**

```ts
{
  input: {
    text: string,
    title?: string
  },
  outputs: Array<"audio" | "image" | "simple_video">,
  options?: {
    voice?: string,
    language?: string,
    visualStyle?: "diagram" | "illustration" | "schematic" | "infographic",
    format?: "mp3" | "wav" | "mp4",
    resolution?: "720p" | "1080p"
  }
}
```

**Sorties**

```ts
{
  jobId?: string,
  assets: Array<
    | { kind: "audio"; url: string; durationSec: number }
    | { kind: "image"; url: string; prompt?: string }
    | { kind: "simple_video"; url: string; manifest?: object }
  >
}
```

**Exemple Knowledge**

Knowledge fournit une leçon générée par S3. S5 retourne :

- une version audio ;
- éventuellement une vidéo simple avec visuels synchronisés.

**Réutilisation hors Knowledge**

- accessibilité ;
- micro-learning ;
- onboarding produit ;
- capsules vidéo ;
- supports audio.

---

## Architecture recommandée

### Démarrage réaliste

```txt
Knowledge App + Backend/BFF
  -> S1 Document Intelligence API
  -> S2 Semantic Index API
  -> S3 Learning Content API
```

Ce découpage suffit pour couvrir :

- importer un document ;
- extraire texte, résumé et plan ;
- détecter doublons et contenus proches ;
- générer un plan de cours ;
- générer fiches, questions et corrections.

### Extension plus tard

```txt
Knowledge App + Backend/BFF
  -> S1 Document Intelligence API
  -> S2 Semantic Index API
  -> S3 Learning Content API
  -> S4 Research & Critique API
  -> S5 Media Generation API
```

S4 arrive quand l'enrichissement, la fraîcheur et les annotations critiques deviennent prioritaires.

S5 arrive quand audio, vidéo simple ou visuels pédagogiques deviennent vraiment utilisés.

---

## Workflows orchestrés

### Importer un document et obtenir résumé + plan

```txt
Knowledge
  -> S1 /document/analyze
       Entrée : PDF, DOCX, URL ou texte
       Sortie : texte, blocs, résumé, plan documentaire, idées clés
  -> S2 /semantic/search
       Entrée : idées clés + corpus Knowledge
       Sortie : doublons, contenus proches, notions déjà présentes
  -> S3 /learning/generate
       Entrée : résumé + plan documentaire + idées clés + niveau cible
       Sortie : plan de cours pédagogique
Knowledge
  -> affiche une proposition à l'utilisateur
  -> stocke seulement si validation ou mode automatique autorisé
```

### Générer un cours depuis plusieurs sources

```txt
Knowledge
  -> S1 analyse chaque source
  -> S3 combine les résumés, plans et idées clés
  -> S2 vérifie les doublons et homonymes
Knowledge
  -> crée le cours, modules, chapitres, sections, notions et tags
```

### Enrichir un cours existant

```txt
Knowledge
  -> S4 recherche et critique
  -> S2 compare avec l'existant
  -> S3 reformule en contenu pédagogique si besoin
Knowledge
  -> propose ou intègre selon le mode choisi
```

### Créer une évaluation

```txt
Knowledge
  -> S3 génère les questions
Knowledge
  -> affiche l'évaluation
  -> S3 corrige les réponses libres
Knowledge
  -> met à jour la maîtrise dans sa propre base
```

---

## Pourquoi les autres modules ne doivent pas être des microservices maintenant

| Sujet | Décision |
|---|---|
| Maîtrise | Backend Knowledge. C'est important, mais pas assez réutilisable tel quel au départ. |
| Révision espacée | Backend Knowledge ou librairie interne. À extraire seulement si plusieurs apps l'utilisent. |
| Tags | Stockage et fusion dans Knowledge. S2 aide seulement à désambiguïser. |
| Knowledge Graph | Backend Knowledge au départ. Trop lié au modèle de connaissance. |
| Mode livre | Workflow Knowledge qui utilise S1, S2 et S3. Pas un service séparé au début. |
| Tuteur chat | S3 fournit la réponse ; l'interface conversationnelle reste dans Knowledge. |
| Auth | Provider ou backend classique. Pas une valeur différenciante. |
| Billing | Provider ou backend classique. |
| RGPD export/suppression | Backend Knowledge, car il doit agréger toutes les données internes. |
| Notifications | Provider ou backend classique. |
| Gamification | Backend Knowledge. Trop spécifique au produit. |

---

## Décision finale

La bonne architecture n'est pas :

```txt
1 épique = 1 service
```

La bonne architecture est :

```txt
Knowledge garde le métier produit.
Les services externes fournissent seulement des capacités réutilisables et lourdes.
```

Donc le découpage cible est :

```txt
1. Document Intelligence API
2. Semantic Index API
3. Learning Content API
4. Research & Critique API
5. Media Generation API
```

Et au démarrage, les trois premiers suffisent largement.
