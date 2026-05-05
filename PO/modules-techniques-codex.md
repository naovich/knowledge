# Knowledge — Modules techniques réutilisables

Ce document identifie les modules techniques qui méritent d’être extraits de l’application Knowledge sous forme d’API réutilisables.

La cible reste volontairement limitée :

- **3 services utiles au démarrage** : S1, S2, S3 ;
- **5 services maximum à terme** : ajout possible de S4 et S5 ;
- le reste reste dans l’application Knowledge.

## Philosophie de découpage

| Module | Rôle court |
|---|---|
| S1 | Préparer une source brute. |
| S2 | Analyser intelligemment le contenu préparé, sans contexte Knowledge. |
| S3 | Produire un résultat pédagogique contextualisé avec l’existant Knowledge. |
| S4 | Rechercher, critiquer et vérifier des informations externes. |
| S5 | Générer des médias audio, image ou vidéo. |

Flux cible :

```txt
Source brute
  -> S1 prépare : texte, blocs, structure visible, références
  -> S2 analyse : résumé, idées clés, concepts, tags candidats, liens candidats
  -> S3 contextualise : notions retenues, rapprochements, rattachements, cours, contenus pédagogiques
  -> Knowledge affiche, stocke, valide, modifie, masque ou supprime
```

## Catalogue synthétique

| # | Service | Statut | Niveau | Épiques sources |
|---|---|---|---|---|
| S1 | Document Preparation API | À extraire en priorité | Générique | E2, E11 |
| S2 | Semantic Analysis API | À extraire en priorité | Générique intelligent | E1, E2, E8, E11 |
| S3 | Learning Context API | À extraire en priorité | Pédagogique contextualisé | E2, E3, E5, E6, E7, E8, E11 |
| S4 | Research & Critique API | À extraire plus tard | Générique | E8, E9 |
| S5 | Media Generation API | Optionnel / extension | Générique | E3-F10, E3-F11, E3-F12 |

## Ce qui reste dans Knowledge

| Domaine | Pourquoi ça reste dans l’application |
|---|---|
| Domaines, cours, modules, chapitres, sections, notions | Modèle métier central. |
| Tags stockés, fusion de tags, historique de fusion | Décision produit et donnée utilisateur. |
| Arbre de progression | Vue et navigation Knowledge. |
| Maîtrise, score, progression | Données d’apprentissage propres à l’utilisateur. |
| Révision espacée | Workflow applicatif au démarrage. |
| Notes, fiches validées, annotations personnelles | Données utilisateur. |
| Knowledge Graph | À garder dans Knowledge tant qu’il n’est pas utilisé par plusieurs apps. |
| Workspace, tableau de bord, préférences | Expérience Knowledge. |
| Auth, abonnement, RGPD, notifications | SaaS classique. |
| Gamification | Expérience produit. |

Règle importante : les services externes peuvent **préparer**, **analyser**, **contextualiser**, **proposer** ou **générer**. Knowledge reste responsable de **stocker**, **valider**, **modifier**, **masquer**, **supprimer** et **afficher**.

---

## S1 — Document Preparation API

**Rôle**

Préparer une source brute pour qu’elle soit exploitable par S2 ou S3.

**Périmètre**

- Recevoir une source : fichier, URL, texte, image, audio, vidéo.
- Identifier le type et les métadonnées disponibles.
- Extraire le texte exploitable.
- Normaliser le texte.
- Découper en blocs citables.
- Détecter la structure visible de la source : titres, pages, paragraphes, tableaux, horodatages.
- Conserver les références source.
- Retourner les limites techniques de traitement.

**Hors périmètre**

- Résumer.
- Extraire les idées clés.
- Détecter les notions ou concepts.
- Proposer des tags.
- Comparer avec l’existant Knowledge.
- Générer un contenu pédagogique.

**Entrée principale**

```ts
POST /document/prepare
{
  source:
    | { kind: "file"; bytes: Base64; mimeType: string; filename: string }
    | { kind: "url"; url: string }
    | { kind: "text"; text: string; title?: string }
}
```

**Sortie principale**

```ts
{
  documentId: string,
  sourceType: string,
  metadata: object,
  text?: string,
  blocks?: Array<object>,
  visibleStructure?: Array<object>,
  processingLimits: Array<object>
}
```

---

## S2 — Semantic Analysis API

**Rôle**

Analyser intelligemment le contenu préparé, sans connaître l’application qui le consomme.

**Périmètre**

- Générer un résumé agnostique.
- Extraire les idées clés.
- Détecter les concepts ou notions candidates.
- Identifier définitions, exemples, cas concrets et thèmes.
- Proposer des tags candidats.
- Proposer des liens simples candidats.
- Signaler les ambiguïtés internes au contenu.
- Conserver la traçabilité vers les blocs sources.

**Hors périmètre**

- Extraire ou OCRiser une source brute.
- Savoir si une notion existe déjà dans Knowledge.
- Savoir si l’utilisateur maîtrise une notion.
- Proposer un rattachement dans un cours existant.
- Fusionner des tags existants.
- Générer un cours final.

**Entrée principale**

```ts
POST /semantic/analyze
{
  document: {
    documentId: string,
    text?: string,
    blocks?: Array<object>,
    visibleStructure?: Array<object>,
    metadata?: object
  }
}
```

**Sortie principale**

```ts
{
  documentId: string,
  summary?: object,
  keyIdeas?: Array<object>,
  conceptCandidates?: Array<object>,
  definitions?: Array<object>,
  examples?: Array<object>,
  tagCandidates?: Array<object>,
  simpleLinkCandidates?: Array<object>,
  ambiguities?: Array<object>
}
```

---

## S3 — Learning Context API

**Rôle**

Transformer les résultats S1/S2 en résultat pédagogique contextualisé avec l’existant fourni par l’application.

**Périmètre**

- Générer un plan pédagogique.
- Retenir les notions importantes pour un objectif donné.
- Qualifier les notions par rapport à l’existant fourni : nouvelle, proche, déjà présente, maîtrisée, fragile ou incertaine.
- Proposer des rattachements dans une structure existante.
- Générer leçons, explications, exemples, fiches, flashcards et questions.
- Corriger une réponse libre.
- Répondre comme tuteur contextualisé.
- Conserver les références source.

**Hors périmètre**

- Préparer techniquement une source brute.
- Produire un résumé purement agnostique.
- Stocker dans Knowledge.
- Appliquer une décision utilisateur.
- Calculer officiellement le score de maîtrise.

**Entrée principale**

```ts
POST /learning/contextualize
{
  task: string,
  input: {
    topic?: string,
    preparedDocument?: object,
    semanticAnalysis?: object,
    question?: string,
    userAnswer?: string
  },
  learningContext?: {
    targetLevel?: string,
    objective?: string,
    existingCourses?: Array<object>,
    existingNotions?: Array<object>,
    existingTags?: Array<object>,
    userMastery?: Array<object>,
    weakNotions?: Array<object>
  }
}
```

**Sortie principale**

```ts
{
  result:
    | { kind: "learning_plan"; title: string; modules: Array<object> }
    | { kind: "important_notions"; notions: Array<object> }
    | { kind: "attachment_proposals"; proposals: Array<object> }
    | { kind: "lesson_content"; content: string }
    | { kind: "flashcards"; cards: Array<object> }
    | { kind: "quiz"; questions: Array<object> }
    | { kind: "grade_answer"; feedback: string }
    | { kind: "tutor_answer"; answer: string },
  aiOnlyParts?: Array<object>
}
```

---

## S4 — Research & Critique API

**Rôle**

Rechercher des informations externes, vérifier la fraîcheur d’un contenu et signaler obsolescence, contradiction ou nuance.

**Entrées typiques**

- sujet ;
- question de recherche ;
- contenu à vérifier ;
- sources autorisées ou exclues ;
- date de référence.

**Sorties typiques**

- résultats de recherche ;
- sources ;
- résumé critique ;
- signaux d’obsolescence ;
- contradictions ou nuances ;
- proposition d’approfondissement.

---

## S5 — Media Generation API

**Rôle**

Générer des médias pédagogiques à partir d’un contenu fourni.

**Entrées typiques**

- script ;
- texte pédagogique ;
- style attendu ;
- voix ;
- format image, audio ou vidéo.

**Sorties typiques**

- audio ;
- image ;
- vidéo simple ;
- métadonnées de génération.

---

## Exemples de workflows Knowledge

### Importer une source et afficher les notions importantes

```txt
Knowledge
  -> S1 /document/prepare
       Sortie : texte, blocs, structure visible, références
  -> S2 /semantic/analyze
       Sortie : résumé, idées clés, concepts candidats, tags candidats
  -> S3 /learning/contextualize
       Entrée : résultat S1 + résultat S2 + contexte Knowledge
       Sortie : notions retenues, statut contextualisé, justification
Knowledge affiche le résultat S3.
```

### Proposer un rattachement

```txt
Knowledge
  -> S3 /learning/contextualize
       Entrée : notions candidates S2 + cours/notions/tags existants
       Sortie : propositions de rattachement
Knowledge affiche les propositions et applique les décisions utilisateur.
```

### Générer un cours depuis plusieurs sources

```txt
Knowledge
  -> S1 prépare chaque source
  -> S2 analyse chaque source
  -> S3 combine les analyses avec le contexte Knowledge
Knowledge affiche ou intègre selon le mode choisi.
```

### Enrichir un cours existant

```txt
Knowledge
  -> S4 recherche et critique
  -> S2 analyse les contenus trouvés si nécessaire
  -> S3 contextualise avec le cours existant
Knowledge propose ou intègre selon le mode choisi.
```

## Ordre de priorité

1. Document Preparation API
2. Semantic Analysis API
3. Learning Context API
4. Research & Critique API
5. Media Generation API
