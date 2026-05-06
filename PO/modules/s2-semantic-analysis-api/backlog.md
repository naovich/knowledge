# S2 — Semantic Analysis API

## Objectif

Analyser un contenu préparé afin d’en extraire une compréhension sémantique agnostique.

## Positionnement

S2 reçoit un document préparé par S1 et produit des éléments de compréhension indépendants de Knowledge : résumé, idées clés, concepts, notions candidates, tags candidats et relations simples candidates. S2 ne connaît pas les cours, notions, tags ou profils utilisateur existants.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Résumé agnostique | Produire une synthèse fidèle au contenu fourni. |
| Idées clés | Extraire les idées importantes sans les rattacher à un cours. |
| Concepts candidats | Repérer les concepts et notions présents dans le contenu. |
| Définitions et exemples | Identifier les définitions, exemples et cas concrets présents dans la source. |
| Descriptions d’images | Décrire en texte les images fournies avec le document préparé. |
| Tags candidats | Proposer des libellés de classement sans vérifier les tags existants. |
| Relations simples candidates | Proposer des liens non typés entre concepts du même contenu. |
| Ambiguïtés internes | Signaler les termes ambigus dans le contenu analysé. |
| Traçabilité | Relier les éléments extraits aux blocs ou références source fournis par S1. |

## Hors responsabilité

| Élément | Module concerné |
|---|---|
| Extraction brute, OCR, transcription | S1 |
| Comparaison avec les cours ou notions Knowledge | S3 |
| Statut déjà présent, proche, maîtrisé ou fragile | S3 |
| Rattachement à un cours, chapitre, section ou notion existante | S3 |
| Génération d’un cours final | S3 |
| Stockage, validation, modification ou suppression | Knowledge |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S2-F1 | Générer un résumé agnostique | P0 | À réaliser |
| S2-F2 | Extraire les idées clés | P0 | À réaliser |
| S2-F3 | Détecter les concepts ou notions candidates | P0 | À réaliser |
| S2-F4 | Identifier définitions, exemples et cas concrets | P1 | À réaliser |
| S2-F5 | Décrire les images du document | P1 | À réaliser |
| S2-F6 | Proposer des tags candidats | P1 | À réaliser |
| S2-F7 | Proposer des relations simples candidates | P1 | À réaliser |
| S2-F8 | Signaler les ambiguïtés internes au contenu | P1 | À réaliser |
| S2-F9 | Conserver la traçabilité vers les blocs sources | P0 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S2-E1 | Synthèse et idées clés | Produire une compréhension synthétique du contenu. |
| S2-E2 | Extraction de concepts | Repérer les concepts, notions, définitions et exemples. |
| S2-E3 | Tags et relations candidates | Proposer des tags et relations simples sans contexte applicatif. |
| S2-E4 | Traçabilité et ambiguïtés | Conserver les sources et signaler les ambiguïtés internes. |

## Contrat API principal

```ts
POST /semantic/analyze
{
  document: {
    documentId: string,
    text?: string,
    blocks?: Array<object>,
    assets?: Array<object>,
    tableOfContents?: Array<object>,
    metadata?: object
  },
  options?: {
    summarize?: boolean,
    extractKeyIdeas?: boolean,
    extractConcepts?: boolean,
    extractDefinitions?: boolean,
    describeImages?: boolean,
    suggestTags?: boolean,
    suggestSimpleLinks?: boolean,
    preserveSourceRefs?: boolean
  }
}
```

## Sortie attendue

```ts
{
  documentId: string,
  summary?: {
    text: string,
    sourceRefs?: object[]
  },
  keyIdeas?: Array<{
    label: string,
    description?: string,
    sourceRefs?: object[]
  }>,
  conceptCandidates?: Array<{
    label: string,
    description?: string,
    evidenceRefs?: object[]
  }>,
  definitions?: Array<{
    term: string,
    definition: string,
    sourceRefs?: object[]
  }>,
  examples?: Array<{
    label?: string,
    text: string,
    sourceRefs?: object[]
  }>,
  imageDescriptions?: Array<{
    assetId: string,
    description: string,
    visibleText?: string,
    sourceRefs?: object[]
  }>,
  tagCandidates?: Array<{
    label: string,
    reason?: string,
    sourceRefs?: object[]
  }>,
  simpleLinkCandidates?: Array<{
    fromLabel: string,
    toLabel: string,
    reason?: string,
    sourceRefs?: object[]
  }>,
  ambiguities?: Array<{
    label: string,
    reason: string,
    sourceRefs?: object[]
  }>
}
```

## User stories détaillées

## S2-E1 — Synthèse et idées clés

### S2-E1-US1 — Générer un résumé agnostique

En tant que consommateur d’API, je veux recevoir un résumé fidèle au contenu afin d’en comprendre rapidement le sujet.

**Critères d’acceptation**

- Le résumé reste fidèle au contenu fourni.
- Le résumé conserve les références source disponibles.
- Le résumé ne transforme pas le contenu en cours.

### S2-E1-US2 — Extraire les idées clés

En tant que consommateur d’API, je veux recevoir les idées principales afin de savoir ce que contient la source.

**Critères d’acceptation**

- Chaque idée clé possède un libellé.
- Chaque idée clé peut contenir une description courte.
- Chaque idée clé conserve les références source disponibles.

## S2-E2 — Extraction de concepts

### S2-E2-US1 — Détecter les concepts ou notions candidates

En tant que consommateur d’API, je veux recevoir les concepts présents dans un contenu afin de pouvoir les exploiter dans un workflow métier.

**Critères d’acceptation**

- Chaque concept candidat possède un libellé.
- Chaque concept candidat peut contenir une description courte.
- Chaque concept candidat conserve les passages qui le justifient quand ils existent.

### S2-E2-US2 — Identifier définitions et exemples

En tant que consommateur d’API, je veux repérer les définitions et exemples présents dans un contenu.

**Critères d’acceptation**

- Les définitions détectées indiquent le terme concerné.
- Les exemples détectés indiquent le passage source.
- Les résultats restent liés au document analysé.

### S2-E2-US3 — Décrire les images du document

En tant que consommateur d’API, je veux recevoir une description textuelle des images fournies avec le document afin de rendre leur contenu exploitable.

**Critères d’acceptation**

- Chaque description d’image est reliée à l’identifiant de l’image concernée.
- La description indique ce qui est visible dans l’image.
- Le texte visible déjà fourni dans le document préparé peut être repris séparément.
- La description conserve les références source disponibles.

## S2-E3 — Tags et relations candidates

### S2-E3-US1 — Proposer des tags candidats

En tant que consommateur d’API, je veux recevoir des tags candidats afin de classer le contenu dans une application.

**Critères d’acceptation**

- Chaque tag candidat possède un libellé.
- Chaque tag candidat peut contenir une raison.
- Les tags candidats ne sont pas comparés aux tags existants d’une application.

### S2-E3-US2 — Proposer des relations simples candidates

En tant que consommateur d’API, je veux recevoir des liens simples entre concepts afin d’identifier des connexions potentielles.

**Critères d’acceptation**

- Chaque relation contient un concept source et un concept cible.
- Les relations sont non typées.
- Les relations ne sont pas présentées comme des prérequis.

## S2-E4 — Traçabilité et ambiguïtés

### S2-E4-US1 — Signaler les ambiguïtés internes

En tant que consommateur d’API, je veux connaître les termes ambigus d’un contenu afin de les traiter correctement dans l’application consommatrice.

**Critères d’acceptation**

- Une ambiguïté indique le terme concerné.
- Une ambiguïté contient une raison lisible.
- Une ambiguïté conserve les références source disponibles.

### S2-E4-US2 — Conserver les références source

En tant que consommateur d’API, je veux que les éléments extraits restent reliés aux passages d’origine.

**Critères d’acceptation**

- Les résumés, idées clés, concepts, tags et liens peuvent contenir des références source.
- Les références source proviennent du document préparé par S1.
- La sortie permet d’afficher l’origine d’un élément extrait.
