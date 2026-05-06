# S1 — Document Preparation API

## Objectif

Transformer une source brute en document exploitable, lisible et traçable.

## Positionnement

S1 transforme une source brute en document préparé.

Le module reçoit une source, identifie sa nature, extrait son contenu exploitable, le normalise, le segmente et attribue à chaque bloc un repère d’origine quand ce repère existe dans la source.

Le résultat attendu est un document stable, lisible, structuré et traçable, utilisable tel quel par une application cliente.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Réception de source | Accepter un fichier, une URL ou un texte brut, y compris document, image, audio ou vidéo. |
| Identification | Déterminer le type de source, la langue et les métadonnées disponibles. |
| Extraction brute | Récupérer le texte exploitable depuis la source. |
| Normalisation | Nettoyer et ordonner le texte dans un format stable. |
| Segmentation documentaire | Découper le contenu selon sa structure documentaire observable : couverture, titre, chapitre, section, paragraphe, liste, tableau, citation, note, image, page ou segment horodaté. |
| Sommaire | Produire une navigation structurée de la source à partir de son organisation observable : couverture, chapitres, sections, pages, annexes ou segments horodatés. |
| Repères d’origine | Indiquer, quand c’est possible, où se trouve chaque bloc dans la source : page, URL, titre visible, paragraphe, zone, horodatage ou numéro d’image. |
| Limites techniques | Retourner les erreurs, zones illisibles, OCR approximatif, transcription partielle ou format non supporté. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S1-F1 | Recevoir une source fichier, URL, texte, image, audio ou vidéo | P0 | À réaliser |
| S1-F2 | Identifier le type de source et ses métadonnées | P0 | À réaliser |
| S1-F3 | Extraire le texte exploitable | P0 | À réaliser |
| S1-F4 | Normaliser le texte extrait | P0 | À réaliser |
| S1-F5 | Produire des blocs documentaires stables | P0 | À réaliser |
| S1-F6 | Produire le sommaire de la source | P0 | À réaliser |
| S1-F7 | Conserver les repères d’origine des blocs | P0 | À réaliser |
| S1-F8 | Préparer une source audio ou vidéo en transcription horodatée | P2 | Extension |
| S1-F9 | Préparer les images et PDF scannés | P2 | Extension |
| S1-F10 | Retourner les limites techniques de traitement | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S1-E1 | Réception et identification de source | Recevoir une source et identifier son type réel. |
| S1-E2 | Extraction et normalisation | Produire un texte exploitable, stable et lisible. |
| S1-E3 | Blocs documentaires et repères d’origine | Découper le contenu selon la structure documentaire observable et localiser les blocs dans la source. |
| S1-E4 | Sources multimodales et limites techniques | Gérer OCR, transcription, erreurs partielles et formats difficiles. |

## API HTTP et sécurité

| Élément | Décision |
|---|---|
| Versionnement | URI versionnée. Toutes les routes S1 sont préfixées par `/v1`. |
| Content-Type acceptés en requête | `application/json` (source en URL, texte ou bytes Base64) et `multipart/form-data` (upload binaire direct pour fichiers, images, audios, vidéos). |
| Content-Type retourné en réponse | `application/json`. |
| Sécurité | API privée. La stratégie d’authentification (JWT, API key) sera précisée dans une phase ultérieure. En phase de développement, l’API peut être accessible sans authentification ou via un mécanisme provisoire. |
| Langue de la spec OpenAPI | Anglais pour les noms de routes, paramètres, descriptions et codes. Les valeurs `language` suivent la convention BCP 47 (`en`, `fr`, `en-US`, etc.). |

## Contrat API principal

```ts
POST /v1/document/prepare
{
  source:
    | { kind: "file"; bytes: Base64; mimeType: string; filename: string }
    | { kind: "url"; url: string }
    | { kind: "text"; text: string; title?: string }
    | { kind: "image"; bytes: Base64; mimeType: string; filename?: string }
    | { kind: "audio"; bytes: Base64; mimeType: string; filename?: string }
    | { kind: "video"; bytes: Base64; mimeType: string; filename?: string },
  options?: {
    language?: string,
    outputs?: Array<
      | "metadata"
      | "fullText"
      | "blocks"
      | "tableOfContents"
      | "assets"
      | "processingLimits"
      | "all"
    >,
    textFormat?: "plain" | "markdown" | "html",
    scannedDocumentMode?: "detect_only" | "ocr" | "page_images" | "ocr_and_page_images",
    assetDelivery?: "inline" | "metadata_only"
  }
}
```

L’équivalent `multipart/form-data` accepte deux formes :

- pour `file`, `image`, `audio` ou `video` : une partie `source` décrivant la source, une partie `file` obligatoire contenant le binaire, et une partie `options` optionnelle ;
- pour `url` ou `text` : une partie `source` décrivant la source et une partie `options` optionnelle.

## Options de sortie

| Option | Sortie demandée |
|---|---|
| `metadata` | Métadonnées disponibles : titre, auteur, langue, nombre de pages, durée ou nombre de mots. |
| `fullText` | Texte complet extrait dans le format demandé : texte brut, Markdown ou HTML. C’est la sortie principale de S1 et elle contient les références aux assets présents dans le flux documentaire. |
| `blocks` | Découpage documentaire optionnel du `fullText` : titres, chapitres, paragraphes, tableaux, assets, transcriptions. Demander `blocks` implique le retour de `fullText`. |
| `tableOfContents` | Sommaire ou navigation structurée de la source : couverture, chapitres, sections, pages, annexes ou segments horodatés. |
| `assets` | Fichiers, médias ou ressources référencées : images, audios, vidéos, documents, visuels ou ressources externes récupérées dans la source. |
| `processingLimits` | Limites techniques rencontrées pendant la préparation : page illisible, OCR partiel, transcription partielle, format non supporté. |
| `all` | Toutes les sorties que S1 peut produire pour la source donnée. |

Si `outputs` est absent, S1 retourne toutes les sorties qu’il peut produire pour la source donnée.

## Options de traitement

| Option | Description |
|---|---|
| `language` | Langue attendue ou préférée pour l’extraction quand elle est connue. |
| `textFormat` | Format demandé pour `fullText` : texte brut, Markdown ou HTML. |
| `scannedDocumentMode` | Traitement demandé pour une image ou un document scanné : détection seule, OCR, pages rendues en images, ou les deux. Par défaut : `detect_only`. |
| `assetDelivery` | Mode de livraison des assets binaires extraits par S1. Valeurs : `inline` (bytes en Base64 dans la réponse) ou `metadata_only` (réponse sans bytes, uniquement les métadonnées de l’asset). Par défaut : `inline`. |

Valeurs de `assetDelivery` :

| Valeur | Comportement |
|---|---|
| `inline` | Les assets binaires extraits par S1 sont retournés avec leurs bytes en Base64 dans `assets[].bytes`. La réponse est auto-suffisante : le client peut afficher ou exploiter le contenu sans appel supplémentaire. |
| `metadata_only` | Les assets binaires extraits ne contiennent pas de bytes. Seuls `assetId`, `mimeType`, `filename`, `caption`, `sourceRef` et le rôle sont retournés. Le client qui souhaite les bytes peut re-soumettre la source à S1 (le `documentId` déterministe garantit la cohérence). |

`assetDelivery` n’affecte pas les assets référencés par URL externe (rôle `external_reference`) : ils sont retournés via `assets[].url` indépendamment du mode.

Valeurs de `scannedDocumentMode` :

| Valeur | Comportement |
|---|---|
| `detect_only` | S1 signale que la source est scannée ou majoritairement scannée, sans faire d’OCR et sans retourner les pages comme images. |
| `ocr` | S1 tente de produire du texte exploitable à partir de l’image ou du document scanné. |
| `page_images` | S1 retourne les pages ou zones scannées comme assets image, sans exiger de texte reconnu. |
| `ocr_and_page_images` | S1 retourne le texte reconnu quand il existe et les pages ou zones scannées comme assets image. |

Les sorties demandées déterminent les traitements nécessaires :

- `fullText` est la représentation texte principale du document préparé ;
- `blocks` est une structuration optionnelle rattachée au `fullText` ;
- si `outputs` contient `blocks`, S1 retourne aussi `fullText` et `fullTextFormat` ;
- si `outputs` contient `fullText`, le `fullText` retourné doit contenir les références aux assets présents dans le flux documentaire ;
- si `outputs` contient `fullText` et que le `fullText` référence des assets, S1 retourne automatiquement les entrées `assets` nécessaires, même si `assets` n’a pas été demandé explicitement ;
- si une source audio ou vidéo demande `fullText`, S1 produit une transcription horodatée ;
- si une image ou un PDF scanné demande `fullText`, S1 suit `scannedDocumentMode` pour savoir s’il doit faire de l’OCR, retourner les pages en images, ou les deux ;
- si `scannedDocumentMode` est absent, S1 utilise `detect_only` comme comportement par défaut pour une image ou un document scanné ;
- si `scannedDocumentMode` vaut `detect_only`, S1 signale l’état scanné dans `processingLimits` sans produire de texte OCR ni d’assets de pages ;
- si `scannedDocumentMode` vaut `page_images`, S1 retourne les pages ou zones scannées comme assets image et ne garantit pas de `fullText` textuel ;
- si `assets` est demandé, S1 retourne les fichiers, médias ou ressources référencées quand ils existent ;
- quand un asset est présent dans le flux documentaire et que `fullText` est demandé, S1 insère dans `fullText` une référence stable vers l’asset ;
- quand `fullText` contient une référence à un asset, S1 retourne l’entrée `assets` correspondante pour que la référence soit résoluble ;
- les repères d’origine sont retournés quand ils existent dans les sorties concernées.

## Références d’assets dans `fullText`

Quand `fullText` contient une image ou un asset extrait, S1 utilise l’identifiant stable de l’asset.

| Format demandé | Représentation sans légende source | Représentation avec légende source |
|---|---|---|
| `plain` | `[asset:image:asset_001]` | `[asset:image:asset_001]` |
| `markdown` | `![](asset://asset_001)` | `![Légende source](asset://asset_001)` |
| `html` | `<img src="asset://asset_001" alt="">` | `<img src="asset://asset_001" alt="Légende source">` |

S1 n’invente pas de légende. Si la source ne fournit pas de légende explicite pour l’asset, l’`alt` Markdown ou HTML est vide. La légende reste retournée séparément dans `assets[].caption` quand elle existe, pour que le client choisisse comment l’afficher.

La même valeur `assetId` est utilisée dans :

- le bloc documentaire correspondant ;
- l’entrée correspondante dans `assets` ;
- la référence insérée dans `fullText`.

`sourceRef` localise l’asset dans la source originale. `fullTextRange` localise la référence à l’asset dans le `fullText` retourné.

## Sortie attendue

```ts
{
  documentId: string,
  sourceType: "pdf" | "doc" | "docx" | "web" | "text" | "audio" | "video" | "image" | "book" | "other",
  metadata: {
    title?: string,
    author?: string,
    language?: string,
    pageCount?: number,
    durationSec?: number,
    wordCount?: number
  },
  fullText?: string,
  fullTextFormat?: "plain" | "markdown" | "html",
  blocks?: Array<{
    blockId: string,
    order: number,
    kind:
      | "cover"
      | "title"
      | "chapter_title"
      | "section_title"
      | "paragraph"
      | "list"
      | "table"
      | "quote"
      | "footnote"
      | "bibliography"
      | "appendix"
      | "page_break"
      | "image"
      | "transcript"
      | "other",
    fullTextRange?: {
      start: number,
      end: number,
      unit: "character",
      format: "plain" | "markdown" | "html"
    },
    assetId?: string,
    sourceRef?: SourceRef
  }>,
  assets?: Array<{
    assetId: string,
    kind: "image" | "audio" | "video" | "document" | "external_url" | "other",
    role?: "embedded_asset" | "page_image" | "external_reference" | "source_snapshot" | "other",
    mimeType?: string,
    filename?: string,
    bytes?: Base64,
    url?: string,
    caption?: string,
    sourceRef?: SourceRef
  }>,
  tableOfContents?: Array<{
    title?: string,
    kind: "cover" | "chapter" | "section" | "page" | "appendix" | "timestamp_segment" | "other",
    level?: number,
    blockId?: string,
    sourceRef?: SourceRef
  }>,
  processingLimits: Array<{
    code: string,
    message: string,
    sourceRef?: SourceRef
  }>
}

type SourceRef = {
  page?: number,
  elementType?: "paragraph" | "image" | "table" | "block" | "segment" | "other",
  elementNumber?: number,
  url?: string,
  timestampStartSec?: number,
  timestampEndSec?: number,
  area?: string
}
```

## Paramètres de sortie

| Paramètre | Description |
|---|---|
| `documentId` | Identifiant stable du document préparé par S1, dérivé de manière déterministe de la source et des options de traitement : un même appel produit le même `documentId`. |
| `sourceType` | Type de source reconnu : PDF, DOC/DOCX, page web, texte, audio, vidéo, image, livre ou autre type supporté. |
| `metadata` | Métadonnées disponibles dans la source ou déduites techniquement : titre, auteur, langue, nombre de pages, durée ou nombre de mots. |
| `fullText` | Texte complet extrait et normalisé dans le format demandé. C’est la sortie principale. Quand un asset est présent dans le flux documentaire, `fullText` contient une référence stable à l’asset correspondant. |
| `fullTextFormat` | Format réel de `fullText` : texte brut, Markdown ou HTML. |
| `blocks` | Découpage documentaire optionnel du `fullText` en éléments stables : titres, chapitres, paragraphes, listes, tableaux, assets, transcription ou autre bloc. |
| `blocks.blockId` | Identifiant stable d’un bloc documentaire. |
| `blocks.order` | Position du bloc dans l’ordre documentaire retourné. |
| `blocks.kind` | Type documentaire du bloc. La valeur `other` est utilisée quand le bloc ne correspond à aucun type prévu. |
| `blocks.fullTextRange` | Position du contenu du bloc dans `fullText`, quand `fullText` et `blocks` sont retournés ensemble et que la position peut être déterminée. Pour un asset, cette plage correspond à la référence `asset://...` ou `[asset:...]` insérée dans `fullText`. |
| `blocks.assetId` | Identifiant de l’asset associé au bloc, par exemple une image extraite ou une vidéo référencée. |
| `blocks.sourceRef` | Repère d’origine du bloc dans la source originale. Le format est défini par `SourceRef`. |
| `assets` | Ressources extraites ou référencées dans la source, par exemple image, audio, vidéo, document ou URL externe. |
| `assets.assetId` | Identifiant stable de l’asset. |
| `assets.kind` | Type d’asset. La valeur `external_url` est utilisée pour une ressource distante référencée par URL. La valeur `other` est utilisée si l’asset ne correspond pas à un type prévu. |
| `assets.role` | Fonction de l’asset dans la sortie S1. Le rôle explique pourquoi l’asset est présent, indépendamment de son type. |
| `assets.mimeType` | Type MIME de l’asset quand il est connu. |
| `assets.filename` | Nom de fichier proposé pour l’asset extrait quand il est disponible. |
| `assets.bytes` | Bytes de l’asset binaire encodés en Base64. Présent uniquement pour les assets binaires extraits par S1 (rôles `embedded_asset`, `page_image`, `source_snapshot`) et seulement quand `assetDelivery` vaut `inline`. |
| `assets.url` | URL de l’asset quand la ressource est distante ou référencée sans être copiée dans la réponse. Utilisé pour les assets référencés par URL externe (rôle `external_reference`). |
| `assets.caption` | Légende ou texte associé à l’asset quand cette information existe explicitement dans la source. |
| `assets.sourceRef` | Repère d’origine de l’asset dans la source originale. Le format est défini par `SourceRef`. |
| `tableOfContents` | Sommaire ou navigation structurée de la source. |
| `tableOfContents.title` | Titre affichable de l’entrée de sommaire quand il existe. |
| `tableOfContents.kind` | Type d’entrée de sommaire. La valeur `other` est utilisée quand l’entrée ne correspond à aucun type prévu. |
| `tableOfContents.level` | Niveau hiérarchique de l’entrée quand il existe. |
| `tableOfContents.blockId` | Bloc documentaire correspondant à l’entrée de sommaire quand ce lien peut être établi. |
| `tableOfContents.sourceRef` | Repère d’origine de l’entrée de sommaire. Le format est défini par `SourceRef`. |
| `processingLimits` | Limites techniques rencontrées pendant la préparation. |
| `processingLimits.code` | Code stable de limite technique. |
| `processingLimits.message` | Message lisible décrivant la limite rencontrée. |
| `processingLimits.sourceRef` | Repère d’origine concerné par la limite quand il existe. Le format est défini par `SourceRef`. |

## Identifiants

| Identifiant | Format | Portée | Détermination |
|---|---|---|---|
| `documentId` | Hash hexadécimal de 16 caractères (SHA-256 tronqué) | Globale | Calculé de manière déterministe à partir de la source et des options de traitement. Un même appel produit le même `documentId`. |
| `blockId` | `b{ordre:04d}` (par exemple `b0001`, `b0042`) | Locale au document | Suit l’ordre du bloc dans la sortie. Stable pour un même `documentId`. |
| `assetId` | `a{ordre:03d}` (par exemple `a001`, `a042`) | Locale au document | Suit l’ordre d’apparition de l’asset dans la sortie. Stable pour un même `documentId`. |

Les `blockId` et `assetId` ne sont pas globalement uniques : ils n’ont de sens que dans le contexte du `documentId` qui les retourne. La combinaison `(documentId, blockId)` ou `(documentId, assetId)` est, elle, unique.

## Format `SourceRef`

`SourceRef` indique où se trouve un élément dans la source originale. Le format reste volontairement simple.

| Champ | Description |
|---|---|
| `page` | Page concernée quand la source est paginée. |
| `elementType` | Type d’élément localisé dans la source : paragraphe, image, tableau, bloc, segment ou autre. |
| `elementNumber` | Numéro de cet élément dans la page ou dans la source. |
| `url` | URL d’origine quand la source ou l’élément vient du web. |
| `timestampStartSec` / `timestampEndSec` | Début et fin en secondes pour une source audio ou vidéo. |
| `area` | Zone ou repère visuel simple quand il est utile, par exemple `haut de page`, `colonne droite`, `zone centrale`. |

Quand la source ne possède pas de repère d’origine pertinent, par exemple `kind: "text"` brut sans URL ni pagination, `sourceRef` peut être absent.

Exemples :

```ts
{ page: 12, elementType: "paragraph", elementNumber: 3 }
{ page: 12, elementType: "image", elementNumber: 1, area: "centre de la page" }
{ url: "https://example.com/article" }
{ timestampStartSec: 42.5, timestampEndSec: 58.0 }
{ page: 3, area: "colonne droite" }
```

## Rôles d’assets

| Rôle | Description |
|---|---|
| `embedded_asset` | Ressource présente à l’intérieur de la source, par exemple une image dans un PDF, un schéma dans un DOCX ou une vidéo intégrée dans une page web. |
| `page_image` | Image générée par S1 pour représenter une page ou une zone scannée. Elle sert à conserver une version visuelle exploitable du document scanné. |
| `external_reference` | Ressource externe pointée par une URL dans la source, par exemple une vidéo YouTube, un fichier distant ou une image hébergée ailleurs. |
| `source_snapshot` | Copie ou représentation conservée de la source originale, par exemple le fichier PDF d’entrée ou une capture de page web. |
| `other` | Rôle non couvert par les valeurs précédentes. |

Codes de limites techniques attendus :

| Code | Signification |
|---|---|
| `SCANNED_DOCUMENT_DETECTED` | La source est scannée ou majoritairement scannée, sans traitement OCR ni rendu image demandé. |
| `OCR_PARTIAL` | Le texte OCR a été reconnu partiellement. |
| `OCR_UNAVAILABLE` | L’OCR n’a pas pu être effectué. |
| `TRANSCRIPTION_PARTIAL` | La transcription audio ou vidéo est partielle. |
| `UNREADABLE_ZONE` | Une zone de la source est illisible. |
| `UNSUPPORTED_FORMAT` | Le format de source n’est pas supporté. |

## Codes HTTP de réponse

| Code | Quand | Exemple |
|---|---|---|
| `200 OK` | La préparation a été effectuée, même partiellement. Les éventuelles dégradations sont signalées dans `processingLimits`. | OCR partiel, format de source non supporté (`UNSUPPORTED_FORMAT`), zone illisible, transcription partielle. |
| `400 Bad Request` | La requête est invalide côté client. | `source` absente, `kind` inconnu, JSON malformé, `bytes` vides ou tronqués. |
| `413 Payload Too Large` | Le payload dépasse la taille maximale acceptée. | Fichier au-delà de la limite serveur. |
| `415 Unsupported Media Type` | Le `Content-Type` HTTP de la requête n’est pas géré. Concerne le transport HTTP, pas le `mimeType` de la source. | Le client envoie autre chose que `application/json` ou `multipart/form-data`. |
| `500 Internal Server Error` | Erreur serveur non récupérable. | Bug, dépendance externe en panne. |

Un format de source non géré (`mimeType` non reconnu par S1) reste un cas `200` avec `UNSUPPORTED_FORMAT` dans `processingLimits`. Il ne déclenche pas un `415`.

## Schéma d’erreur

Toute réponse HTTP non-200 utilise le même schéma d’erreur.

```ts
{
  error: {
    code: string,
    message: string,
    details?: object
  }
}
```

| Champ | Description |
|---|---|
| `error.code` | Code stable identifiant l’erreur, en `UPPER_SNAKE_CASE`. Cohérent avec les codes utilisés dans `processingLimits` quand un même cas peut apparaître à la fois en limite et en erreur. |
| `error.message` | Message lisible décrivant l’erreur. Destiné au diagnostic, pas à l’affichage utilisateur final. |
| `error.details` | Objet libre, optionnel, contenant un contexte supplémentaire spécifique à l’erreur (champ fautif, taille reçue, raison précise, etc.). |

Codes d’erreur attendus :

| Code | Code HTTP | Signification |
|---|---|---|
| `EMPTY_SOURCE` | 400 | La source fournie est vide ou ne contient pas de contenu exploitable. |
| `INVALID_REQUEST` | 400 | La requête est mal formée ou un champ obligatoire est manquant ou invalide. |
| `PAYLOAD_TOO_LARGE` | 413 | Le payload dépasse la taille maximale acceptée. |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Le `Content-Type` HTTP n’est pas géré. |
| `INTERNAL_ERROR` | 500 | Erreur serveur non récupérable. |

## User stories détaillées

## S1-E1 — Réception et identification de source

### S1-E1-US1 — Recevoir une source brute

En tant que consommateur d’API, je veux envoyer un fichier, une URL, un texte, une image, un audio ou une vidéo afin d’obtenir un document préparé.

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
- Un format non supporté retourne une réponse contenant `UNSUPPORTED_FORMAT` dans `processingLimits`.
- Une source partiellement exploitable retourne les données disponibles et les limites techniques associées.

## S1-E2 — Extraction et normalisation

### S1-E2-US1 — Extraire le texte exploitable

En tant que consommateur d’API, je veux récupérer le texte lisible d’une source afin de pouvoir l’afficher, le rechercher ou le traiter.

**Critères d’acceptation**

- Le texte extrait respecte l’ordre de lecture principal.

### S1-E2-US2 — Normaliser le texte

En tant que consommateur d’API, je veux recevoir un texte stable afin que les traitements suivants puissent l’utiliser sans retraitement lourd.

**Critères d’acceptation**

- Le texte est retourné dans un format stable.
- Le format de texte demandé est respecté quand il est supporté : texte brut, Markdown ou HTML.
- Le Markdown conserve l’organisation documentaire visible avec des titres, listes, tableaux et paragraphes.
- Le HTML conserve l’organisation documentaire visible avec des balises structurantes simples.
- Les assets présents dans le flux documentaire sont représentés dans `fullText` par une référence stable à leur `assetId`.
- Si `fullText` référence un asset, l’entrée correspondante est retournée dans `assets`.
- Les tableaux ou listes détectables sont représentés de manière lisible.
- Le résultat conserve les repères d’origine disponibles.

## S1-E3 — Blocs documentaires et repères d’origine

### S1-E3-US1 — Produire des blocs documentaires

En tant que consommateur d’API, je veux recevoir des blocs documentaires stables afin de manipuler le contenu sans perdre son organisation d’origine.

**Critères d’acceptation**

- Chaque bloc possède un identifiant stable.
- Chaque bloc possède un ordre explicite dans le document préparé.
- Chaque bloc indique son type documentaire : couverture, titre, titre de chapitre, titre de section, paragraphe, liste, tableau, citation, note, bibliographie, annexe, saut de page, image ou transcription.
- Les blocs sont rattachés au `fullText` retourné.
- Un bloc peut porter un repère d’origine.
- Le découpage suit la structure documentaire observable de la source.
- Un bloc indique sa position dans le `fullText` avec `fullTextRange` quand cette position peut être déterminée.
- Pour un bloc associé à un asset, `fullTextRange` indique la position de la référence à l’asset dans le `fullText`.
- `fullTextRange.start` est inclusif et `fullTextRange.end` est exclusif.
- `fullTextRange.format` correspond au format exact du `fullText` retourné.

### S1-E3-US2 — Produire le sommaire

En tant que consommateur d’API, je veux récupérer le sommaire d’une source afin de naviguer dans son organisation observable.

**Critères d’acceptation**

- Les titres et niveaux visibles sont retournés quand ils existent.
- Les pages, sections ou horodatages disponibles sont conservés comme repères d’origine.
- Le sommaire reprend l’organisation observée dans la source.
- Une entrée de sommaire peut référencer le bloc documentaire correspondant avec `blockId`.

## S1-E4 — Sources multimodales et limites techniques

### S1-E4-US1 — Préparer une source audio ou vidéo

En tant que consommateur d’API, je veux envoyer une source audio ou vidéo afin de recevoir une transcription horodatée.

**Critères d’acceptation**

- La transcription est découpée en blocs.
- Les blocs peuvent contenir des horodatages.
- Les limites de transcription sont retournées.

### S1-E4-US2 — Préparer les images, PDF scannés et ressources visuelles

En tant que consommateur d’API, je veux récupérer les images, ressources visuelles et texte lisible issus d’une image, d’un PDF scanné ou d’une source contenant des médias.

**Critères d’acceptation**

- Les images ou ressources détectées sont retournées comme assets.
- Chaque asset retourné possède un identifiant stable.
- Le même `assetId` est utilisé dans `assets`, dans le bloc correspondant et dans la référence insérée dans `fullText` quand `fullText` est demandé.
- Chaque asset retourné conserve son repère d’origine quand il existe.
- Une légende présente dans la source peut être retournée avec l’asset.
- Une vidéo ou ressource distante peut être retournée comme asset avec une URL.
- Si `scannedDocumentMode` vaut `detect_only`, S1 signale que la source est scannée ou majoritairement scannée sans lancer d’OCR ni produire d’assets de pages.
- Si `scannedDocumentMode` vaut `ocr`, le texte reconnu est retourné quand il existe.
- Si `scannedDocumentMode` vaut `page_images`, les pages ou zones scannées sont retournées comme assets image avec le rôle `page_image`.
- Si `scannedDocumentMode` vaut `ocr_and_page_images`, le texte reconnu et les pages ou zones scannées sont retournés quand ils existent.
- Les zones illisibles sont signalées dans les limites techniques.
- Le résultat conserve la source originale.
