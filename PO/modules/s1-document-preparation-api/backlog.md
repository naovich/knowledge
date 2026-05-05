# S1 — Document Preparation API

## Objectif

Transformer une source brute en document exploitable, lisible et traçable.

## Positionnement

S1 est le module le moins interprétatif de la chaîne. Il prépare techniquement une source pour qu’un autre module puisse l’analyser. Il ne résume pas, ne détecte pas les notions et ne décide pas ce qui est important à apprendre.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Réception de source | Accepter un fichier, une URL ou un texte brut. |
| Identification | Déterminer le type de source, la langue et les métadonnées disponibles. |
| Extraction brute | Récupérer le texte exploitable depuis la source. |
| Normalisation | Nettoyer et ordonner le texte dans un format stable. |
| Segmentation | Découper le contenu en blocs stables et citables. |
| Structure visible | Repérer les titres, pages, paragraphes, tableaux, sections ou horodatages présents dans la source. |
| Références source | Conserver les liens entre blocs et source d’origine. |
| Limites techniques | Retourner les erreurs, zones illisibles, OCR approximatif, transcription partielle ou format non supporté. |

## Hors responsabilité

| Élément | Module concerné |
|---|---|
| Résumé | S2 |
| Idées clés | S2 |
| Notions ou concepts candidats | S2 |
| Tags candidats | S2 |
| Liens simples candidats | S2 |
| Sélection pédagogique | S3 |
| Comparaison avec les cours ou notions existantes | S3 |
| Rattachement dans Knowledge | S3 propose, Knowledge applique |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S1-F1 | Recevoir une source fichier, URL ou texte | P0 | À réaliser |
| S1-F2 | Identifier le type de source et ses métadonnées | P0 | À réaliser |
| S1-F3 | Extraire le texte exploitable | P0 | À réaliser |
| S1-F4 | Normaliser le texte extrait | P0 | À réaliser |
| S1-F5 | Produire des blocs citables stables | P0 | À réaliser |
| S1-F6 | Détecter la structure visible de la source | P0 | À réaliser |
| S1-F7 | Conserver les références source | P0 | À réaliser |
| S1-F8 | Transcrire audio ou vidéo en texte horodaté | P2 | Extension |
| S1-F9 | Extraire le texte d’une image ou d’un PDF scanné | P2 | Extension |
| S1-F10 | Retourner les limites techniques de traitement | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S1-E1 | Réception et identification de source | Recevoir une source et identifier son type réel. |
| S1-E2 | Extraction et normalisation | Produire un texte exploitable, stable et lisible. |
| S1-E3 | Blocs citables et références | Découper le contenu et conserver les liens avec la source. |
| S1-E4 | Sources multimodales et limites techniques | Gérer OCR, transcription, erreurs partielles et formats difficiles. |

## Contrat API principal

```ts
POST /document/prepare
{
  source:
    | { kind: "file"; bytes: Base64; mimeType: string; filename: string }
    | { kind: "url"; url: string }
    | { kind: "text"; text: string; title?: string },
  options?: {
    language?: string,
    extractText?: boolean,
    detectVisibleStructure?: boolean,
    preserveSourceRefs?: boolean,
    transcribeMedia?: boolean,
    ocrImages?: boolean
  }
}
```

## Sortie attendue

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
    kind: "title" | "paragraph" | "list" | "table" | "image" | "transcript",
    text?: string,
    sourceRef?: object
  }>,
  visibleStructure?: Array<{
    title: string,
    level?: number,
    sourceRef?: object
  }>,
  processingLimits: Array<{
    code: string,
    message: string,
    sourceRef?: object
  }>
}
```

## User stories détaillées

## S1-E1 — Réception et identification de source

### S1-E1-US1 — Recevoir une source brute

En tant que consommateur d’API, je veux envoyer un fichier, une URL ou un texte afin d’obtenir un document préparé.

**Règles**

- Une source possède un type réel ou détecté.
- Une source possède un identifiant de document retourné par S1.
- Les métadonnées disponibles sont retournées sans interprétation pédagogique.

**Critères d’acceptation**

- Une source valide retourne un `documentId`.
- Le type de source est indiqué.
- Les métadonnées disponibles sont retournées.

### S1-E1-US2 — Signaler une source inexploitable

En tant que consommateur d’API, je veux recevoir un état clair quand la source ne peut pas être préparée.

**Critères d’acceptation**

- Une source vide retourne une erreur structurée.
- Un format non supporté retourne une erreur structurée.
- Une source partiellement exploitable retourne les données disponibles et les limites techniques associées.

## S1-E2 — Extraction et normalisation

### S1-E2-US1 — Extraire le texte exploitable

En tant que consommateur d’API, je veux récupérer le texte lisible d’une source afin de pouvoir l’afficher ou l’envoyer à un module d’analyse.

**Critères d’acceptation**

- Le texte extrait respecte l’ordre de lecture principal.
- Les artefacts techniques détectables sont limités.
- Le texte extrait peut être utilisé sans ouvrir la source originale.

### S1-E2-US2 — Normaliser le texte

En tant que consommateur d’API, je veux recevoir un texte stable afin que les traitements suivants puissent l’utiliser sans retraitement lourd.

**Critères d’acceptation**

- Le texte est retourné dans un format stable.
- Les tableaux ou listes détectables sont représentés de manière lisible.
- Le résultat conserve les références source disponibles.

## S1-E3 — Blocs citables et références

### S1-E3-US1 — Produire des blocs citables

En tant que consommateur d’API, je veux recevoir des blocs stables afin de relier un contenu dérivé à un passage précis.

**Critères d’acceptation**

- Chaque bloc possède un identifiant stable.
- Chaque bloc indique son type.
- Un bloc peut porter une référence source.

### S1-E3-US2 — Détecter la structure visible

En tant que consommateur d’API, je veux récupérer la structure visible d’une source afin d’en comprendre l’organisation documentaire.

**Critères d’acceptation**

- Les titres et niveaux visibles sont retournés quand ils existent.
- Les pages, sections ou horodatages disponibles sont conservés comme références.
- La structure visible ne transforme pas la source en plan pédagogique.

## S1-E4 — Sources multimodales et limites techniques

### S1-E4-US1 — Préparer une source audio ou vidéo

En tant que consommateur d’API, je veux recevoir une transcription horodatée afin de traiter un média comme un document textuel.

**Critères d’acceptation**

- La transcription est découpée en blocs.
- Les blocs peuvent contenir des horodatages.
- Les limites de transcription sont retournées.

### S1-E4-US2 — Préparer une image ou un PDF scanné

En tant que consommateur d’API, je veux récupérer le texte lisible d’une image ou d’un PDF scanné.

**Critères d’acceptation**

- Le texte reconnu est retourné quand il existe.
- Les zones illisibles sont signalées dans les limites techniques.
- Le résultat conserve la source originale.
