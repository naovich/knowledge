

# Vision backend — Knowledge

## 1. Objectif

Ce document pose les choix techniques et architecturaux pour les APIs backend du projet Knowledge.

L’objectif n’est pas de définir une architecture figée pour une seule API, mais une vision générale réutilisable pour plusieurs APIs ou modules techniques : ingestion de documents, analyse sémantique, contextualisation pédagogique, recherche, génération média, progression, révision, etc.

Le backend doit rester :

- simple à comprendre ;
- modulaire ;
- testable ;
- compatible avec une approche OpenAPI-first ;
- suffisamment propre pour évoluer sans adopter une complexité inutile dès le départ.

---

## 2. Choix principal : Fastify + OpenAPI-first

Le choix retenu est d’utiliser une approche **OpenAPI-first** avec **Fastify**.

Cela signifie que le contrat HTTP est écrit en premier dans un fichier OpenAPI, par exemple :

```txt
openapi/api.openapi.yaml
```

Puis le serveur utilise ce contrat pour exposer les routes et contrôler les entrées.

Flux général :

```txt
openapi.yaml
  ↓
Fastify + fastify-openapi-glue
  ↓
controller lié à operationId
  ↓
service métier
  ↓
repository / port / client externe
  ↓
réponse API
```

## 3. Pourquoi OpenAPI-first ?

L’approche OpenAPI-first est intéressante pour Knowledge car plusieurs APIs devront communiquer entre elles ou être consommées par un frontend.

Elle permet de :

- définir clairement les routes, entrées et réponses avant l’implémentation ;
- générer ou typer des clients frontend ;
- valider automatiquement une partie des entrées HTTP ;
- éviter que la documentation diverge du comportement attendu ;
- faciliter la création de plusieurs APIs cohérentes.

Le contrat OpenAPI devient la source de vérité de l’API HTTP.

Exemple :

```yaml
paths:
  /documents/analyze:
    post:
      operationId: analyzeDocument
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - text
                - language
              properties:
                text:
                  type: string
                  minLength: 10
                language:
                  type: string
                  enum:
                    - fr
                    - en
```

Dans cet exemple, `fastify-openapi-glue` peut relier automatiquement l’opération `analyzeDocument` à une fonction portant le même nom dans le controller.

---

## 4. Pourquoi pas NestJS comme base principale ?

NestJS reste un excellent framework pour construire une API structurée avec modules, controllers, providers, guards, pipes et injection de dépendances.

Cependant, NestJS est naturellement plus orienté **code-first** avec `@nestjs/swagger` :

```txt
Code NestJS + DTO + décorateurs
  ↓
Swagger généré
```

Dans Knowledge, le besoin est plutôt inverse :

```txt
Swagger / OpenAPI
  ↓
Routes + validation + handlers
```

Pour cette raison, Fastify avec `fastify-openapi-glue` est plus adapté pour les APIs OpenAPI-first.

NestJS pourrait rester envisageable pour certains services si une API a besoin d’un cadre plus imposé, mais ce n’est pas le choix par défaut pour les APIs contract-first.

---

## 5. Architecture modulaire pragmatique

L’architecture retenue est une architecture modulaire, inspirée de NestJS et de la Clean Architecture, mais avec des noms simples.

Chaque domaine fonctionnel possède son propre module.

Exemple :

```txt
src
  modules
    documents
    courses
    sources
    mastery
    revision
    assistant
```

Chaque module peut contenir :

```txt
modules
  documents
    controllers
    services
    repositories
    ports
    dto
    errors
    documents.module.ts
```

Les dossiers doivent rester utiles. On évite de créer une structure trop profonde si un dossier ne contient qu’un seul fichier.

Une structure simple est préférée au départ :

```txt
modules
  documents
    controllers
      documents.controller.ts
    services
      analyze-document.service.ts
      document-parser.service.ts
      document-summarizer.service.ts
    repositories
      document-analysis.repository.ts
    ports
      document-llm.port.ts
      document-storage.port.ts
    dto
      analyze-document.dto.ts
    errors
      documents.errors.ts
    documents.module.ts
```

Si le module grossit, il pourra être découpé plus finement.

---

## 6. Rôle des principaux éléments

### Controller

Le controller reçoit la requête HTTP et appelle le service adapté.

Dans Fastify OpenAPI-first, le controller est un objet de handlers dont les méthodes correspondent aux `operationId` du fichier OpenAPI.

Exemple :

```ts
export function createDocumentsController(deps: {
  analyzeDocumentService: AnalyzeDocumentService
}) {
  return {
    async analyzeDocument(request, reply) {
      const result = await deps.analyzeDocumentService.execute({
        userId: request.user.id,
        text: request.body.text,
        language: request.body.language,
      })

      return reply.status(200).send(result)
    },
  }
}
```

Règle importante : le controller doit rester fin.

Il peut :

- lire la requête ;
- récupérer l’utilisateur authentifié ;
- appeler un service ;
- retourner une réponse.

Il ne doit pas contenir la logique métier principale.

---

### Service

Le service porte le scénario applicatif.

Il orchestre les actions nécessaires : validation métier simple, appel à un parser, appel à un LLM, sauvegarde, etc.

Exemple :

```ts
export class AnalyzeDocumentService {
  constructor(
    private readonly documentAnalysisRepository: DocumentAnalysisRepository,
    private readonly documentSummarizerService: DocumentSummarizerService,
  ) {}

  async execute(input: AnalyzeDocumentInput) {
    const text = input.text.trim()

    if (text.length < 10) {
      throw new Error("DOCUMENT_TOO_SHORT")
    }

    const analysis = await this.documentSummarizerService.summarize({
      text,
      language: input.language,
    })

    if (!analysis.summary || analysis.keyPoints.length === 0) {
      throw new Error("INVALID_ANALYSIS_RESULT")
    }

    return this.documentAnalysisRepository.save({
      userId: input.userId,
      text,
      language: input.language,
      summary: analysis.summary,
      keyPoints: analysis.keyPoints,
      plan: analysis.plan,
    })
  }
}
```

Dans cette architecture, il est accepté que le service contienne des protections métier simples.

Exemples :

- texte vide après `trim` ;
- quota utilisateur dépassé ;
- résultat IA invalide ;
- fichier non exploitable ;
- analyse impossible dans un contexte donné.

---

### Repository

Le repository sert à lire ou écrire les données.

Il cache les détails de persistance : Prisma, SQL, MongoDB, S3, fichier local, etc.

Exemple :

```ts
export class DocumentAnalysisRepository {
  async save(input: SaveDocumentAnalysisInput) {
    return prisma.documentAnalysis.create({
      data: input,
    })
  }

  async findById(id: string) {
    return prisma.documentAnalysis.findUnique({
      where: { id },
    })
  }
}
```

Le service ne doit pas manipuler directement Prisma si le module commence à grossir.

Préférer :

```ts
await documentAnalysisRepository.save(data)
```

plutôt que :

```ts
await prisma.documentAnalysis.create(...)
```

---

### Port

Un port est une interface qui décrit ce dont un service a besoin sans imposer l’implémentation.

Il est surtout utile pour les dépendances interchangeables : LLM, stockage, moteur de recherche, OCR, génération média, etc.

Exemple :

```ts
export interface DocumentLlmPort {
  analyze(input: {
    text: string
    language: "fr" | "en"
  }): Promise<{
    summary: string
    keyPoints: string[]
    plan: string[]
  }>
}
```

Ensuite, plusieurs implémentations peuvent exister :

```txt
BedrockDocumentLlm
OpenAiDocumentLlm
MockDocumentLlm
```

Le service dépend du port, pas de l’outil concret.

Cela permet de remplacer Bedrock par OpenAI, un mock de test ou un modèle local sans changer la logique applicative.

---

### DTO

Les DTO décrivent les données d’entrée ou de sortie côté application.

Ils peuvent être proches du contrat OpenAPI, mais ils ne remplacent pas forcément le fichier OpenAPI.

Exemple :

```ts
export type AnalyzeDocumentInput = {
  userId: string
  text: string
  language: "fr" | "en"
}
```

Le DTO sert surtout à typer clairement les échanges entre controller et service.

---

## 7. Place des entities

Les entities ne sont pas obligatoires au début.

Dans beaucoup de cas, une API simple peut rester sur :

```txt
controller → service → repository
```

avec les validations simples dans :

```txt
OpenAPI + service
```

Il ne faut pas créer une entity uniquement pour refaire des contrôles déjà gérés par OpenAPI, DTO ou service.

Exemple de cas où une entity n’est pas nécessaire :

```txt
recevoir un texte
  ↓
appeler un LLM
  ↓
sauvegarder le résultat
  ↓
retourner résumé + points clés + plan
```

Une entity devient utile seulement si un objet métier a un vrai cycle de vie ou des règles répétées dans plusieurs services.

Exemples :

```txt
pending → queued → analyzing → analyzed
                 ↓
               failed
```

ou encore :

```txt
RetryAnalysisService
CancelAnalysisService
ReprocessDocumentService
AnalyzeDocumentService
```

Si tous ces services manipulent les mêmes règles de statut, une entity `Document` peut devenir utile pour centraliser les transitions.

Décision actuelle :

- ne pas forcer les entities au départ ;
- commencer avec services + repositories + ports ;
- ajouter des entities seulement quand elles apportent une vraie valeur métier.

---

## 8. Chemin type d’une requête

Exemple pour une API d’analyse de document.

```txt
Client HTTP
  ↓
POST /documents/analyze
  ↓
openapi.yaml valide la forme de la requête
  ↓
fastify-openapi-glue trouve operationId: analyzeDocument
  ↓
documents.controller.ts
  ↓
analyze-document.service.ts
  ↓
document-parser.service.ts si fichier ou source brute
  ↓
document-summarizer.service.ts ou DocumentLlmPort
  ↓
document-analysis.repository.ts
  ↓
réponse HTTP
```

Cette structure est applicable à d’autres APIs.

Exemple pour une API de recherche :

```txt
POST /research/search
  ↓
research.controller.ts
  ↓
search-research.service.ts
  ↓
web-search.port.ts
  ↓
research-result.repository.ts
```

Exemple pour une API de génération média :

```txt
POST /media/generate-audio
  ↓
media.controller.ts
  ↓
generate-audio.service.ts
  ↓
tts.port.ts
  ↓
media-storage.port.ts
  ↓
media.repository.ts
```

---

## 9. Sécurité

Les APIs doivent intégrer les protections de base dès le socle.

Sécurité recommandée :

- authentification JWT ou API key selon le type d’API ;
- rate limiting ;
- CORS restrictif ;
- headers de sécurité ;
- limites de taille des payloads ;
- validation OpenAPI ;
- validation métier dans les services ;
- logs sans données sensibles ;
- gestion centralisée des erreurs ;
- quotas si l’API consomme des modèles IA coûteux.

Pour Fastify :

```txt
@fastify/jwt
@fastify/rate-limit
@fastify/cors
@fastify/helmet
@fastify/multipart
@fastify/sensible
```

La sécurité HTTP est gérée au niveau global ou par opération OpenAPI.

Exemple conceptuel :

```txt
operationId public → pas d’auth
operationId privé → JWT obligatoire
operationId admin → rôle admin obligatoire
```

---

## 10. Gestion des erreurs

Les erreurs doivent être centralisées.

Les services peuvent lever des erreurs métier simples :

```txt
DOCUMENT_TOO_SHORT
INVALID_ANALYSIS_RESULT
USER_QUOTA_EXCEEDED
UNSUPPORTED_FILE_TYPE
```

Un error handler global Fastify transforme ensuite ces erreurs en réponses HTTP cohérentes.

Exemple :

```json
{
  "error": "DOCUMENT_TOO_SHORT",
  "message": "Le document est trop court"
}
```

Objectif : éviter que chaque controller gère ses erreurs à la main.

---

## 11. Organisation générale recommandée

Structure générale possible :

```txt
src
  openapi
    api.openapi.yaml

  modules
    documents
      controllers
      services
      repositories
      ports
      dto
      errors
      documents.module.ts

    sources
      controllers
      services
      repositories
      ports
      dto
      errors
      sources.module.ts

    semantic-analysis
      controllers
      services
      repositories
      ports
      dto
      errors
      semantic-analysis.module.ts

    media
      controllers
      services
      repositories
      ports
      dto
      errors
      media.module.ts

  shared
    config
      env.ts

    http
      security.ts
      error-handler.ts
      plugins.ts

    infrastructure
      prisma.ts
      bedrock.ts
      s3.ts
      logger.ts

  app.ts
  main.ts
```

Chaque module doit être autonome autant que possible.

Le fichier `*.module.ts` assemble les dépendances du module.

Exemple :

```ts
export function createDocumentsModule(deps: DocumentsModuleDeps) {
  const repository = new DocumentAnalysisRepository(deps.prisma)
  const summarizer = new BedrockDocumentSummarizer(deps.bedrockClient)

  const analyzeDocumentService = new AnalyzeDocumentService(
    repository,
    summarizer,
  )

  const controller = createDocumentsController({
    analyzeDocumentService,
  })

  return {
    controller,
  }
}
```

---

## 12. Règles de dépendance

Même avec des noms simples, il faut garder des règles claires.

```txt
controller → service → repository / port
```

À éviter :

```txt
controller → prisma directement
controller → SDK Bedrock directement
service → FastifyRequest
service → FastifyReply
repository → controller
```

À privilégier :

```txt
controller : adapte HTTP vers service
service : orchestre le cas d’usage
repository : lit/écrit les données
port : définit une dépendance interchangeable
implémentation du port : appelle Bedrock, OpenAI, S3, etc.
```

Le service ne doit pas dépendre de Fastify.

Le controller est la frontière HTTP.

---

## 13. Approche de complexité progressive

Le principe retenu est de ne pas sur-architecturer trop tôt.

Démarrage recommandé :

```txt
controllers
services
repositories
dto
```

Ajouter des `ports` quand une dépendance doit être interchangeable.

Ajouter des `entities` seulement quand le métier contient un cycle de vie ou des règles répétées.

Ajouter des sous-dossiers plus fins seulement quand le nombre de fichiers le justifie.

Règle pratique :

| Situation | Choix recommandé |
|---|---|
| API simple | controller + service + repository |
| Dépendance externe interchangeable | ajouter un port |
| Plusieurs providers possibles | port + implémentations |
| Workflow avec statuts complexes | envisager une entity |
| Module qui grossit | découper en sous-dossiers |
| Plusieurs APIs similaires | garder la même convention |

---

## 14. Conclusion

La vision backend retenue est :

```txt
Fastify + OpenAPI-first
architecture modulaire simple
controllers fins
services applicatifs clairs
repositories pour la persistance
ports pour les dépendances interchangeables
entities optionnelles
sécurité et erreurs centralisées
```

Cette approche donne un bon équilibre entre :

- la simplicité de lecture ;
- la rigueur architecturale ;
- la compatibilité avec plusieurs APIs ;
- la capacité à évoluer vers des modules plus complexes si nécessaire.

Le principe directeur est :

```txt
faire simple maintenant,
mais garder une structure qui permet de grandir proprement.
```