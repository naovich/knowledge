# S2 — Semantic Index API

## Objectif

Indexer, rechercher et comparer des contenus par le sens.

## Positionnement

S2 est un module générique de recherche et comparaison sémantique. Il manipule des corpus, des items textuels, des requêtes, des scores de similarité et des verdicts.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Corpus | Créer et maintenir des ensembles logiques de contenus indexés. |
| Indexation | Transformer des textes en représentations sémantiques recherchables. |
| Recherche | Retourner les contenus proches d'une requête. |
| Comparaison | Évaluer la proximité de sens entre deux contenus. |
| Déduplication | Identifier des équivalences probables ou similarités fortes. |
| Désambiguïsation | Aider à choisir entre réutilisation, création ou ambiguïté pour un libellé. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S2-F1 | Créer ou mettre à jour un corpus sémantique | P0 | À réaliser |
| S2-F2 | Indexer des items textuels avec métadonnées | P0 | À réaliser |
| S2-F3 | Rechercher les contenus proches d'une requête | P0 | À réaliser |
| S2-F4 | Comparer deux contenus | P0 | À réaliser |
| S2-F5 | Détecter doublons et contenus proches | P0 | À réaliser |
| S2-F6 | Aider à résoudre un libellé ambigu ou homonyme | P1 | À réaliser |
| S2-F7 | Supprimer ou réindexer un item | P1 | À réaliser |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S2-E1 | Indexation et recherche | Construire et interroger un corpus sémantique. |
| S2-E2 | Comparaison et déduplication | Comparer des contenus et identifier les équivalences ou similarités. |
| S2-E3 | Résolution de libellés et homonymes | Aider une application à distinguer réutilisation, création ou ambiguïté. |

## Contrats API principaux

```ts
POST /semantic/index
POST /semantic/search
POST /semantic/compare
POST /semantic/resolve-label
DELETE /semantic/items/:itemId
```

---

## User stories détaillées

## S2-E1 — Indexation et recherche

### Objectif

Permettre à une application de créer un corpus sémantique, d'y indexer des contenus et de retrouver les contenus proches d'une requête.

### User stories

#### S2-E1-US1 — Indexer des contenus dans un corpus

En tant que consommateur d'API, je veux indexer une liste de contenus afin de pouvoir les retrouver par similarité sémantique.

**Définitions**

| Terme | Définition |
|---|---|
| Corpus | Ensemble logique de contenus indexés, identifié par `corpusId`. |
| Item | Contenu indexé, identifié par `itemId`. |
| Métadonnées | Informations opaques retournées telles quelles à l'appelant. |

**Entrée**

```ts
{
  corpusId: string,
  items: Array<{
    id: string,
    text: string,
    metadata?: object
  }>
}
```

**Sortie**

```ts
{
  indexed: number,
  skipped: Array<{ id: string; reason: string }>
}
```

**Règles**

- Un item sans texte est refusé.
- Les métadonnées sont acceptées sans être interprétées.
- Réindexer un `itemId` existant remplace sa représentation sémantique.
- L'indexation ne modifie pas le texte source fourni.

**Critères d'acceptation**

- Plusieurs items peuvent être indexés en un appel.
- Les items invalides sont signalés sans bloquer les items valides.
- Une recherche ultérieure peut retrouver les items indexés.

---

#### S2-E1-US2 — Rechercher par similarité sémantique

En tant que consommateur d'API, je veux chercher dans un corpus afin d'obtenir les contenus les plus proches d'une requête.

**Entrée**

```ts
{
  corpusId: string,
  query: string,
  topK?: number,
  threshold?: number
}
```

**Sortie**

```ts
{
  matches: Array<{
    id: string,
    score: number,
    metadata?: object
  }>
}
```

**Règles**

- `score` doit être compris entre 0 et 1.
- `threshold` filtre les résultats trop faibles.
- Une liste vide est retournée si aucun résultat ne dépasse le seuil.
- La recherche retourne uniquement des items indexés.

**Critères d'acceptation**

- Les résultats sont triés par score décroissant.
- `topK` limite le nombre de résultats.
- Les métadonnées indexées sont retournées.

---

#### S2-E1-US3 — Supprimer ou réindexer un item

En tant que consommateur d'API, je veux supprimer ou remplacer un item afin de maintenir un corpus aligné avec mes données réelles.

**Règles**

- Supprimer un item absent ne doit pas casser l'appel.
- Réindexer un item doit remplacer l'ancien vecteur.
- La suppression doit empêcher l'item d'apparaître dans les recherches futures.

**Critères d'acceptation**

- Un item supprimé ne ressort plus dans `/semantic/search`.
- Un item réindexé reflète son nouveau texte.
- La réponse retourne un statut clair pour chaque opération.

---

## S2-E2 — Comparaison et déduplication

### Objectif

Comparer des contenus pour aider une application à détecter doublons, contenus proches ou contenus différents.

### User stories

#### S2-E2-US1 — Comparer deux contenus

En tant que consommateur d'API, je veux comparer deux textes afin de savoir s'ils parlent de la même chose.

**Entrée**

```ts
{
  a: { text: string },
  b: { text: string },
  mode?: "strict" | "loose"
}
```

**Sortie**

```ts
{
  comparison: {
    score: number,
    verdict: "equivalent" | "close" | "different",
    sharedConcepts: string[]
  }
}
```

**Règles**

- `equivalent` signifie même sens principal.
- `close` signifie proximité utile mais pas équivalence certaine.
- `different` signifie absence de similarité suffisante.
- En mode `strict`, les faux positifs sont limités.
- En mode `loose`, des proximités plus larges peuvent être remontées.

**Critères d'acceptation**

- Deux reformulations du même concept peuvent être classées `equivalent`.
- Deux concepts liés mais non identiques peuvent être classés `close`.
- Deux contenus sans rapport sont classés `different`.

---

#### S2-E2-US2 — Détecter les doublons dans un corpus

En tant que consommateur d'API, je veux comparer un nouveau contenu avec un corpus afin de repérer les informations déjà présentes.

**Entrée**

```ts
{
  corpusId: string,
  query: string,
  topK?: number,
  threshold?: number
}
```

**Sortie**

```ts
{
  matches: Array<{
    id: string,
    score: number,
    verdict: "equivalent" | "close",
    metadata?: object
  }>
}
```

**Règles**

- La réponse fournit des candidats, scores et verdicts.
- La réponse donne assez d'information pour afficher les candidats à un utilisateur ou à un workflow.
- Un contenu proche ne doit pas être présenté comme doublon certain.

**Critères d'acceptation**

- Un doublon fort est identifié avec un score élevé.
- Les contenus proches sont distingués des équivalents.
- La réponse permet de construire une décision métier dans le système consommateur.

---

## S2-E3 — Résolution de libellés et homonymes

### Objectif

Aider une application à décider si un libellé doit réutiliser un objet existant, créer un nouvel objet contextualisé ou être soumis à décision utilisateur.

### User stories

#### S2-E3-US1 — Résoudre un libellé ambigu

En tant que consommateur d'API, je veux envoyer un libellé et des candidats afin de savoir si le libellé correspond clairement à un candidat existant.

**Entrée**

```ts
{
  label: string,
  candidates: Array<{
    id: string,
    label: string,
    description?: string,
    context?: string
  }>,
  context?: string
}
```

**Sortie**

```ts
{
  labelResolution: {
    decision: "reuse" | "create_new" | "ambiguous",
    candidateId?: string,
    confidence: number,
    reason: string
  }
}
```

**Règles**

- La résolution retourne une recommandation, pas une modification de données.
- `reuse` est autorisé seulement si le sens correspond clairement.
- `create_new` est retourné si aucun candidat ne correspond.
- `ambiguous` est retourné si plusieurs candidats sont plausibles.

**Critères d'acceptation**

- Deux étiquettes homonymes de contextes différents peuvent être distinguées.
- Une ambiguïté retourne les candidats concernés.
- La réponse permet de demander une validation utilisateur ou de créer une étiquette contextualisée dans le système consommateur.

---

#### S2-E3-US2 — Prévenir la fusion abusive par libellé

En tant que consommateur d'API, je veux que la résolution ne se base pas uniquement sur le nom afin d'éviter de regrouper deux concepts différents.

**Règles**

- Deux candidats ayant le même libellé ne sont pas automatiquement équivalents.
- La résolution utilise description, contexte et texte environnant si disponibles.
- Si le contexte est insuffisant, la réponse retourne `ambiguous`.

**Critères d'acceptation**

- Deux libellés `Java` dans des contextes "langage" et "île" ne sont pas fusionnés.
- Un libellé sans contexte peut retourner `ambiguous`.
- La décision contient une justification lisible.
