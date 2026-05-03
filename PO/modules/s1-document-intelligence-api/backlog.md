# S1 — Document Intelligence API

## Objectif

Transformer une source brute en contenu documentaire exploitable par n'importe quel consommateur d'API.

## Positionnement

S1 est un module générique de préparation documentaire. Il reçoit une source brute et retourne une représentation exploitable, traçable et structurée de cette source.

S1 produit des objets neutres :

- texte normalisé ;
- blocs citables ;
- métadonnées ;
- structure documentaire ;
- résumé ;
- idées clés documentaires ;
- avertissements de qualité.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Réception de source | Accepter un fichier, une URL ou un texte brut. |
| Identification | Déterminer le type de source, la langue et les métadonnées disponibles. |
| Extraction | Produire un texte normalisé et lisible. |
| Segmentation | Découper le contenu en blocs stables et citables. |
| Structure documentaire | Détecter titres, parties, sections et ordre de lecture quand ils existent. |
| Synthèse documentaire | Produire un résumé et des idées clés fidèles à la source. |
| Qualité | Signaler les extractions partielles, zones illisibles, OCR approximatif ou limites de transcription. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S1-F1 | Recevoir une source fichier, URL ou texte | P0 | À réaliser |
| S1-F2 | Identifier le type de source et ses métadonnées | P0 | À réaliser |
| S1-F3 | Extraire le texte exploitable | P0 | À réaliser |
| S1-F4 | Produire des blocs citables stables | P0 | À réaliser |
| S1-F5 | Détecter la structure documentaire | P0 | À réaliser |
| S1-F6 | Générer un résumé documentaire | P0 | À réaliser |
| S1-F7 | Extraire les idées clés documentaires | P1 | À réaliser |
| S1-F8 | Transcrire audio ou vidéo en texte horodaté | P2 | Extension |
| S1-F9 | Extraire le texte d'une image ou d'un PDF scanné | P2 | Extension |
| S1-F10 | Retourner des avertissements de qualité d'extraction | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S1-E1 | Analyse et normalisation de source | Recevoir une source et produire un texte exploitable avec blocs citables. |
| S1-E2 | Résumé et structure documentaire | Produire un résumé, un plan documentaire et des idées clés sans logique pédagogique. |
| S1-E3 | Qualité et sources multimodales | Gérer transcription, OCR, erreurs partielles et avertissements. |

## Contrat API principal

```ts
POST /document/analyze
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

## Sortie attendue

```ts
{
  documentId: string,
  sourceType: "pdf" | "doc" | "docx" | "web" | "text" | "audio" | "video" | "image" | "book",
  metadata: object,
  text?: string,
  blocks?: Array<object>,
  summary?: object,
  outline?: Array<object>,
  keyIdeas?: Array<object>,
  warnings: string[]
}
```

---

## User stories détaillées

## S1-E1 — Analyse et normalisation de source

### Objectif

Permettre à une application d'envoyer une source brute et de recevoir un document exploitable sous forme de texte normalisé et de blocs citables.

### User stories

#### S1-E1-US1 — Envoyer une source à analyser

En tant que consommateur d'API, je veux envoyer un fichier, une URL ou un texte afin de recevoir une analyse documentaire exploitable.

**Définitions**

| Terme | Définition |
|---|---|
| Source | Entrée brute fournie à S1 : fichier, URL ou texte. |
| Consommateur d'API | Application, service ou workflow qui appelle l'API. |
| Type de source | Catégorie détectée : PDF, DOC, DOCX, web, texte, audio, vidéo, image ou livre. |

**Entrée**

```ts
{
  source:
    | { kind: "file"; bytes: Base64; mimeType: string; filename: string }
    | { kind: "url"; url: string }
    | { kind: "text"; text: string; title?: string }
}
```

**Sortie minimale**

```ts
{
  documentId: string,
  sourceType: string,
  metadata: object,
  warnings: string[]
}
```

**Règles**

- Une source vide est refusée.
- Un type de fichier non supporté retourne une erreur explicite.
- Le type réel est détecté quand le `mimeType` est absent ou peu fiable.
- La réponse distingue clairement l'identifiant technique du traitement et les données extraites.

**Critères d'acceptation**

- Une source fichier valide retourne un `documentId`.
- Une source URL valide retourne un `documentId`.
- Une source texte valide retourne un `documentId`.
- Une source invalide retourne une erreur structurée.
- La réponse indique le type de source détecté.

---

#### S1-E1-US2 — Extraire le texte exploitable

En tant que consommateur d'API, je veux récupérer le texte exploitable d'une source afin de pouvoir l'afficher, l'indexer ou le réutiliser dans un autre traitement.

**Définitions**

| Terme | Définition |
|---|---|
| Texte exploitable | Texte nettoyé, lisible et ordonné, sans artefacts inutiles d'extraction. |
| Normalisation | Transformation du contenu extrait vers une représentation stable, par exemple Markdown simple. |

**Entrée**

```ts
{
  source: object,
  options: { extractText: true }
}
```

**Sortie**

```ts
{
  documentId: string,
  text: string,
  metadata: { language?: string; wordCount?: number },
  warnings: string[]
}
```

**Règles**

- Le texte doit conserver l'ordre de lecture principal.
- Le texte doit éviter les répétitions dues aux en-têtes, pieds de page ou numéros de page quand ils sont détectables.
- Les tableaux peuvent être convertis en Markdown si `extractTables` est activé.
- Si le texte ne peut être extrait que partiellement, la réponse contient un `warning`.

**Critères d'acceptation**

- Le texte extrait est lisible sans dépendre du fichier d'origine.
- La langue est détectée ou reprise depuis les options.
- Les erreurs partielles n'empêchent pas de retourner le contenu disponible.
- Les limites d'extraction sont indiquées dans `warnings`.

---

#### S1-E1-US3 — Produire des blocs citables

En tant que consommateur d'API, je veux recevoir des blocs citables afin de pouvoir relier un résumé, une idée clé ou un contenu dérivé à un passage précis.

**Définitions**

| Terme | Définition |
|---|---|
| Bloc citable | Unité stable du document : titre, paragraphe, liste, tableau, image ou transcription. |
| `blockId` | Identifiant stable permettant de citer un bloc dans une autre réponse. |
| Offset | Position de début et de fin dans le texte normalisé. |

**Entrée**

```ts
{
  source: object,
  options: { extractText: true, preserveSourceRefs: true }
}
```

**Sortie**

```ts
{
  blocks: Array<{
    blockId: string,
    kind: "heading" | "paragraph" | "list" | "table" | "image" | "transcript",
    text: string,
    page?: number,
    timeRange?: { startSec: number; endSec: number },
    offset?: { start: number; end: number }
  }>
}
```

**Règles**

- Chaque bloc doit avoir un `blockId`.
- Un `blockId` doit être stable pour une même source et une même version du contenu.
- Un bloc ne doit pas mélanger deux passages éloignés.
- Les pages sont indiquées quand la source les fournit.
- Les timestamps sont indiqués pour audio ou vidéo.

**Critères d'acceptation**

- Chaque bloc possède un type.
- Chaque bloc possède un texte ou une référence exploitable.
- Une application peut citer un passage avec `documentId + blockId`.
- Les blocs restent utilisables par un autre système sans connaître le fichier original.

---

## S1-E2 — Résumé et structure documentaire

### Objectif

Produire une lecture documentaire neutre : résumé, plan documentaire et idées clés. Cette épique ne produit pas de plan pédagogique ni d'unités pédagogiques.

### User stories

#### S1-E2-US1 — Générer un résumé documentaire

En tant que consommateur d'API, je veux obtenir un résumé fiable d'une source afin de comprendre rapidement son contenu.

**Définitions**

| Terme | Définition |
|---|---|
| Résumé documentaire | Synthèse neutre du contenu de la source. |
| Point clé | Information importante présente dans la source. |
| Citation source | Référence vers un bloc qui justifie un élément du résumé. |

**Entrée**

```ts
{
  source: object,
  options: { summarize: true, preserveSourceRefs?: true }
}
```

**Sortie**

```ts
{
  summary: {
    short: string,
    keyPoints: string[],
    sourceRefs?: Array<{ blockId: string }>
  }
}
```

**Règles**

- Le résumé doit rester fidèle à la source.
- Le résumé ne doit pas ajouter de contenu absent de la source.
- Si `preserveSourceRefs` est activé, les points clés doivent être rattachés à un ou plusieurs blocs.

**Critères d'acceptation**

- Un résumé court est retourné.
- Les points clés sont distincts du résumé court.
- Les références source sont retournées quand l'option est activée.
- Les limites ou incertitudes sont remontées dans `warnings`.

---

#### S1-E2-US2 — Détecter la structure documentaire

En tant que consommateur d'API, je veux recevoir la structure documentaire afin de naviguer dans la source ou préparer une transformation ultérieure.

**Définitions**

| Terme | Définition |
|---|---|
| Structure documentaire | Organisation du document : titres, chapitres, sections, sous-sections. |
| Plan documentaire | Arbre neutre représentant la structure de la source. |
| Niveau | Profondeur dans le plan documentaire. |

**Entrée**

```ts
{
  source: object,
  options: { extractStructure: true, generateOutline: true }
}
```

**Sortie**

```ts
{
  outline: Array<{
    title: string,
    level: number,
    blockIds: string[]
  }>
}
```

**Règles**

- Le plan documentaire ne doit pas être confondu avec un plan pédagogique.
- Un chapitre documentaire ne devient pas automatiquement un chapitre pédagogique.
- Les niveaux doivent refléter la source quand elle contient une structure détectable.
- Si la structure est faible, la réponse indique une confiance faible ou un warning.

**Critères d'acceptation**

- Les titres principaux sont détectés.
- Les sections sont rattachées au bon niveau quand c'est possible.
- Les éléments du plan référencent les blocs concernés.
- Une source non structurée retourne un plan vide ou minimal, pas un plan inventé.

---

#### S1-E2-US3 — Extraire les idées clés documentaires

En tant que consommateur d'API, je veux obtenir les idées clés de la source afin de préparer une recherche, une indexation ou une génération pédagogique.

**Définitions**

| Terme | Définition |
|---|---|
| Idée clé documentaire | Sujet ou information importante présente dans la source, sans décision pédagogique associée. |

**Entrée**

```ts
{
  source: object,
  options: { extractKeyIdeas: true, preserveSourceRefs: true }
}
```

**Sortie**

```ts
{
  keyIdeas: Array<{
    label: string,
    description: string,
    sourceRefs: Array<{ blockId: string }>
  }>
}
```

**Règles**

- Une idée clé doit être justifiée par la source.
- Une idée clé décrit ce qui est présent dans la source.
- Une idée clé ne porte pas de statut d'apprentissage.
- Une idée clé ne crée pas de structure pédagogique.

**Critères d'acceptation**

- Chaque idée clé possède un libellé.
- Chaque idée clé possède une description courte.
- Chaque idée clé possède une référence source si `preserveSourceRefs` est activé.
- Les idées clés peuvent être réutilisées dans un autre traitement.

---

## S1-E3 — Qualité et sources multimodales

### Objectif

Permettre à S1 de gérer les sources difficiles : audio, vidéo, image, PDF scanné, extraction partielle ou source de qualité faible.

### User stories

#### S1-E3-US1 — Transcrire une source audio ou vidéo

En tant que consommateur d'API, je veux transformer un audio ou une vidéo en texte horodaté afin de l'utiliser comme source documentaire.

**Entrée**

```ts
{
  source: { kind: "file" | "url"; bytes?: Base64; url?: string; mimeType?: string },
  options: { extractText: true }
}
```

**Sortie**

```ts
{
  text: string,
  blocks: Array<{
    blockId: string,
    kind: "transcript",
    text: string,
    timeRange: { startSec: number; endSec: number }
  }>,
  metadata: { durationSec?: number; language?: string },
  warnings: string[]
}
```

**Règles**

- Les segments transcrits doivent conserver les timestamps.
- La réponse indique si la transcription est partielle.
- La transcription produit du texte et des timestamps, pas une évaluation du contenu.

**Critères d'acceptation**

- Une vidéo supportée retourne une transcription.
- Un audio supporté retourne une transcription.
- Les segments sont citables.
- Les erreurs de transcription sont indiquées dans `warnings`.

---

#### S1-E3-US2 — Extraire le texte d'une image ou d'un PDF scanné

En tant que consommateur d'API, je veux extraire du texte depuis une image ou un PDF scanné afin de traiter aussi les sources non textuelles.

**Sortie attendue**

```ts
{
  text?: string,
  blocks?: Array<{ blockId: string; kind: "paragraph" | "table" | "image"; text: string; page?: number }>,
  warnings: string[]
}
```

**Règles**

- La réponse signale quand l'OCR a été utilisé.
- La réponse signale les zones illisibles.
- Les tableaux peuvent être approximatifs, mais cette approximation doit être visible dans `warnings`.
- Une image purement illustrative peut retourner un texte vide sans erreur bloquante.

**Critères d'acceptation**

- Un PDF scanné peut produire du texte.
- Une image contenant du texte peut produire du texte.
- Une absence de texte détectable retourne un warning clair.

---

#### S1-E3-US3 — Retourner des avertissements de qualité

En tant que consommateur d'API, je veux connaître les limites d'extraction afin de ne pas traiter un résultat partiel comme parfaitement fiable.

**Définitions**

| Terme | Définition |
|---|---|
| Warning | Message non bloquant indiquant une limite, une approximation ou une perte possible. |
| Erreur bloquante | Problème empêchant de produire une sortie exploitable. |

**Règles**

- Un warning doit être compréhensible par un développeur et affichable à un PO.
- Un warning doit être rattaché à un bloc ou une page quand c'est possible.
- Une erreur bloquante doit utiliser un code stable.

**Critères d'acceptation**

- Une extraction partielle retourne au moins un warning.
- Un format non supporté retourne une erreur structurée.
- Une page illisible est identifiée.
- Le consommateur d'API peut décider de continuer ou non selon les warnings.
