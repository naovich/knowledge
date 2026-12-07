# E3-US02 — pont local S3 mock indépendant

## Portée

`apps/api/src/s3-learning-plan-bridge.ts` prépare et vérifie une proposition de plan S3 v1 derrière le parcours multisource déjà approuvé. Ce module n'ajoute aucune route, ne modifie ni la structure de cours ni un brouillon, et n'appelle aucun fournisseur. Son résultat est toujours étiqueté **« S3 mock — not AI »**.

Le contrat de fil est celui de `packages/s3-learning-plan-contract` (`@knowledge/s3-learning-plan-contract`, version de contrat `1`). Les invariants de provenance, niveau cible, comptabilisation des sources et bornes sont décrits dans `packages/s3-learning-plan-contract/README.md`. Le positionnement S3 plus large reste documenté dans `PO/modules/s3-learning-context-api/backlog.md` ; ce pont ne réalise que le sous-ensemble `learning_plan` nécessaire à E3-US02.

## Entrée et frontières de confiance

L'appelant ne peut fournir que des identifiants de sources explicitement sélectionnés et le niveau cible. Les champs supplémentaires, notamment du texte ou des citations, sont refusés.

Le branchement futur doit injecter :

- `loadSource(sourceId)`, qui lit la préparation persistée courante et retourne son identifiant de version sûr, son `fullText`, ses blocs et leurs offsets exacts ; la version doit être dérivée de la génération persistée (dans le stockage fichier actuel, le SHA-256 `preparedVersion`), pas d'une valeur cliente ;
- `loadMockSemantic(sourceId, preparedVersion)`, qui adapte uniquement les caches S2 déjà validés par le stockage sémantique, en mode `mock`, pour exactement cette version ; il ne doit ni lancer S2 ni réétiqueter un résultat `llm` ;
- un transport S3, et un délai explicite.

Le pont vérifie que chaque texte est exactement la tranche persistée désignée par ses offsets, construit puis borne la requête avec `parseLearningPlanRequestV1`, et n'envoie pas de contenu reçu du client. Les artefacts S2 trop grands ou sans référence utile ne sont pas projetés ; une référence S2 hors de la préparation courante est refusée.

## Transport local

`makeLoopbackS3LearningPlanTransport({ port })` n'a aucun port par défaut. Il effectue uniquement :

```text
POST http://127.0.0.1:<port>/learning/contextualize
redirect: error
x-execution-mode: mock
```

La réponse doit annoncer `X-Knowledge-S3-Mode: mock` ; une réponse sans ce marqueur ou en mode différent est refusée avant lecture. La réponse JSON est lue avec la borne `resultBytes` du contrat. Aucun secret, clé, document réel, fournisseur ou en-tête d'autorisation n'est prévu. Le transport est injecté dans le pont ; les tests emploient exclusivement des faux synthétiques et n'ouvrent aucune connexion.

## Validation après réponse

La réponse est validée par `parseLearningPlanResultV1` contre une copie privée de la requête réellement soumise. Cela refuse notamment un niveau différent, une source inconnue, un bloc inventé, un bloc cité sous la mauvaise source et un résultat hors bornes.

Après cette validation, `loadSource` est rappelé pour chaque source. Si sa préparation a disparu, est devenue illisible ou porte une autre version, le pont retourne `SOURCE_CHANGED` et la proposition n'est pas publiée. L'utilisateur peut alors relancer depuis les versions courantes.

## Branchement restant, séparé

Le propriétaire de l'intégration peut ultérieurement :

1. adapter le stockage de sources au type `PersistedPreparedSourceSnapshot` sans exposer de contenu client ;
2. adapter les lectures `readSummary`/`readConcepts` déjà validées en ne conservant que `executionMode === "mock"` et les références de la version courante ;
3. créer le transport avec un port de loopback configuré explicitement ;
4. appeler `bridge.generate({ sourceIds, targetLevel })` depuis la route possédée par l'intégrateur ;
5. mapper le `result` validé vers le seam de prévisualisation existant, tout en affichant `disclosure` et sans intégrer automatiquement la structure.

Cette tranche ne modifie volontairement ni `server.ts`, ni `main.ts`, ni `course-structure.ts`, ni `storage.ts`, ni l'application web. Il n'existe donc aucune route ou requête S3 active par défaut.
