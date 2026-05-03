# S4 — Research & Critique API

## Objectif

Rechercher, qualifier et critiquer des informations externes pour aider une application à enrichir ou vérifier un contenu.

## Positionnement

S4 est un module de recherche et critique de contenu. Il aide à trouver des sources externes, qualifier leur pertinence, détecter obsolescence, contradiction ou nuance, puis classer les résultats.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Recherche ciblée | Chercher des sources externes à partir d'un sujet, passage ou intention. |
| Qualification | Estimer fraîcheur, type de source et fiabilité indicative. |
| Critique | Identifier obsolescence, contradiction, nuance ou besoin de remplacement. |
| Classement | Classer une trouvaille en ajout, déjà connu, remplacement, annotation ou approfondissement. |
| Justification | Fournir les sources et raisons associées à chaque décision. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S4-F1 | Lancer une recherche web ciblée | P1 | À cadrer |
| S4-F2 | Qualifier fraîcheur et type de source | P1 | À cadrer |
| S4-F3 | Comparer une trouvaille avec un contexte connu | P1 | À cadrer |
| S4-F4 | Détecter obsolescence ou pratique dépassée | P1 | À cadrer |
| S4-F5 | Détecter contradiction ou nuance | P1 | À cadrer |
| S4-F6 | Retourner une proposition d'enrichissement | P1 | À cadrer |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S4-E1 | Recherche qualifiée | Trouver des sources externes utiles et qualifiées. |
| S4-E2 | Critique et obsolescence | Signaler obsolescence, contradiction ou nuance. |
| S4-E3 | Proposition d'enrichissement | Classer les trouvailles en ajout, déjà connu, remplacement, annotation ou approfondissement. |

---

## User stories détaillées

## S4-E1 — Recherche qualifiée

### Objectif

Permettre à une application de lancer une recherche externe ciblée et d'obtenir des résultats qualifiés.

### User stories

#### S4-E1-US1 — Lancer une recherche ciblée

En tant que consommateur d'API, je veux lancer une recherche à partir d'un sujet ou d'un passage afin d'obtenir des sources pertinentes.

**Entrée**

```ts
{
  target: { text?: string; topic?: string },
  intent: "deepen" | "check_freshness" | "find_updates" | "detect_contradictions",
  filters?: {
    after?: string,
    language?: string,
    allowedDomains?: string[],
    deniedDomains?: string[]
  }
}
```

**Sortie**

```ts
{
  findings: Array<{
    title: string,
    content: string,
    sources: Array<{ url: string; title?: string; publishedAt?: string; excerpt?: string }>
  }>
}
```

**Règles**

- Les filtres de domaine sont respectés si fournis.
- Le type de source est distingué si possible : source officielle, article, forum, documentation, vidéo ou autre.
- Une source n'est jamais présentée comme fiable de manière absolue.

**Critères d'acceptation**

- Une recherche retourne des sources avec URL.
- Les résultats hors sujet sont limités.
- Les dates de publication sont retournées quand disponibles.

---

#### S4-E1-US2 — Qualifier fraîcheur et fiabilité indicative

En tant que consommateur d'API, je veux connaître la fraîcheur et un indice de fiabilité afin de prioriser les résultats.

**Sortie attendue**

```ts
{
  findings: Array<{
    sources: Array<{
      url: string,
      publishedAt?: string,
      reliabilityHint?: number,
      freshnessHint?: number
    }>
  }>
}
```

**Règles**

- `reliabilityHint` est un indice, pas une vérité.
- Une source officielle doit être distinguée d'un forum ou blog.
- La fraîcheur dépend du domaine et de la date disponible.

**Critères d'acceptation**

- Les résultats récents peuvent être identifiés.
- Une source sans date reste exploitable mais signalée comme date inconnue.
- Le consommateur d'API peut trier ou filtrer selon les indices.

---

## S4-E2 — Critique et obsolescence

### Objectif

Identifier les informations anciennes, dépassées, contradictoires ou à nuancer.

### User stories

#### S4-E2-US1 — Détecter une information obsolète

En tant que consommateur d'API, je veux analyser un passage afin de savoir s'il contient une information potentiellement dépassée.

**Entrée**

```ts
{
  target: { text: string; sourceRefs?: object[] },
  intent: "check_freshness",
  context?: { domain?: string }
}
```

**Sortie**

```ts
{
  findings: Array<{
    decision: "annotate" | "replace" | "ignore",
    title: string,
    content: string,
    reason: string,
    confidence: number,
    sources: Array<object>
  }>
}
```

**Règles**

- La réponse explique pourquoi l'information est potentiellement obsolète.
- La réponse fournit une alternative quand elle existe.
- La réponse contient une décision recommandée et ses justifications.

**Critères d'acceptation**

- Une pratique dépassée peut être signalée.
- La recommandation indique `annotate` ou `replace`.
- Les sources utilisées sont retournées.

---

#### S4-E2-US2 — Détecter une contradiction ou une nuance

En tant que consommateur d'API, je veux comparer une information avec des sources externes afin d'identifier contradiction ou nuance.

**Règles**

- Une contradiction doit être distinguée d'une simple nuance.
- La réponse cite les éléments qui justifient son analyse.
- Si la confiance est faible, la réponse le signale.

**Critères d'acceptation**

- Une contradiction retourne une explication claire.
- Une nuance retourne un complément sans invalider forcément le passage initial.
- La sortie est directement exploitable pour créer une annotation, une alerte ou une proposition d'ajout.

---

## S4-E3 — Proposition d'enrichissement

### Objectif

Classer les résultats d'une recherche ou critique en décisions exploitables.

### User stories

#### S4-E3-US1 — Classer une trouvaille

En tant que consommateur d'API, je veux recevoir une décision sur une trouvaille afin de savoir comment l'exploiter.

**Sortie**

```ts
{
  findings: Array<{
    decision: "add" | "ignore" | "already_known" | "replace" | "annotate" | "deepen",
    title: string,
    content: string,
    reason: string,
    confidence: number,
    sources: Array<object>
  }>
}
```

**Règles**

- `add` signifie information nouvelle et utile.
- `already_known` signifie proche d'un contenu existant.
- `replace` signifie qu'une information existante semble devoir être remplacée.
- `annotate` signifie qu'une nuance ou alerte doit être affichée.
- `deepen` signifie utile mais trop avancé ou complémentaire.

**Critères d'acceptation**

- Chaque trouvaille a une décision.
- Chaque décision a une raison.
- Chaque trouvaille conserve ses sources.
- Chaque trouvaille contient assez d'information pour être validée, modifiée, ignorée ou intégrée par un système consommateur.
