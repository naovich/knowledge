# E3-US02 — pont local S3 mock indépendant

## Portée

`apps/api/src/s3-learning-plan-bridge.ts` prépare et vérifie une proposition de plan S3 v1 derrière le parcours multisource déjà approuvé. `s3-course-plan.ts` le branche à une route liée à un cours existant. Cette route ne modifie ni la structure de cours ni un brouillon et n'appelle aucun fournisseur. Son résultat est toujours présenté comme **« S3 mock — pas une IA »**.

Le contrat de fil est celui de `packages/s3-learning-plan-contract` (`@knowledge/s3-learning-plan-contract`, version de contrat `1`). Les invariants de provenance, niveau cible, comptabilisation des sources et bornes sont décrits dans `packages/s3-learning-plan-contract/README.md`. Le positionnement S3 plus large reste documenté dans `PO/modules/s3-learning-context-api/backlog.md` ; ce pont ne réalise que le sous-ensemble `learning_plan` nécessaire à E3-US02.

## Entrée et frontières de confiance

L'appelant ne peut fournir que des identifiants de sources explicitement sélectionnés et le niveau cible. Les champs supplémentaires, notamment du texte ou des citations, sont refusés.

Le branchement injecte :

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

La réponse doit annoncer `X-Knowledge-S3-Mode: mock` ; une réponse sans ce marqueur ou en mode différent est refusée avant lecture. La réponse JSON est lue avec la borne `resultBytes` du contrat. Aucun secret, clé, document réel, fournisseur ou en-tête d'autorisation n'est prévu. Les tests emploient exclusivement des données synthétiques ; les tests API et navigateur démarrent le vrai service mock sur un port loopback éphémère.

## Validation après réponse

La réponse est validée par `parseLearningPlanResultV1` contre une copie privée de la requête réellement soumise. Cela refuse notamment un niveau différent, une source inconnue, un bloc inventé, un bloc cité sous la mauvaise source et un résultat hors bornes.

Après cette validation, `loadSource` est rappelé pour chaque source. Si sa préparation a disparu, est devenue illisible ou porte une autre version, le pont retourne `SOURCE_CHANGED` et la proposition n'est pas publiée. L'utilisateur peut alors relancer depuis les versions courantes.

## Branchement livré et séparation conservée

`POST /api/domains/:domainId/courses/:courseId/plan-proposals/s3-mock` vérifie le cours, refuse tout champ client autre que la sélection, relit la génération S1 et son `preparedVersion`, puis ne projette que des caches S2 déjà validés en mode mock. Le cours et les sources sont revérifiés avant publication.

`KNOWLEDGE_S3_PORT` n'a aucune valeur par défaut : sans port explicite, le GET de capacité annonce `off`, le bouton reste désactivé et la prévisualisation déterministe actuelle est inchangée. Le résultat S3 mock possède un modèle navigateur dédié, reste éditable et ne contient pas le `draftId` ni le discriminant acceptés par la route d'ajout déterministe. Il ne peut donc pas être converti silencieusement en ajout de structure.

## Adoption explicite de la structure (E3-US03)

L’aperçu reste en lecture seule. S’il est adoptable, il renvoie
`proposal.adoption` avec `eligible: true`, un `proposalId` opaque et
`expiresAt`. Le serveur retient le candidat au plus quinze minutes en
mémoire, avec une capacité bornée. Redémarrer ou laisser expirer la
proposition oblige à refaire l’aperçu.

`POST /api/domains/:domainId/courses/:courseId/plan-proposals/s3-mock/apply`
accepte uniquement `{"proposalId":"…","confirm":true}`, en JSON. Le
serveur vérifie le cours, les révisions et les préparations des sources
avant d’ajouter les modules, chapitres et seules sections attestées. Il
ne remplace ni les éléments existants ni le niveau du cours, et ne crée
pas de notions, tags ou liens. Les références et le caractère simulé
restent visibles dans la structure. Les demandes concurrentes n’ajoutent
pas de doublon. Une proposition périmée ou un cours modifié renvoie un
conflit : il faut vérifier le cours puis refaire l’aperçu.

Les références de page restent des liens vers l’original. Pour une
référence sans page, la structure ouvre le bloc préparé dans Knowledge si
la révision enregistrée correspond exactement. Le lecteur charge le
texte et sa révision depuis le même instantané. Si S1 a recréé un bloc
avec le même identifiant dans une autre préparation, le lecteur signale
que la citation n’est plus vérifiable et n’identifie pas ce nouveau
passage comme celui d’origine. La source et l’original restent accessibles.

## Pilote d’aperçu en mode modèle (lecture seule)

Le chemin distinct `/api/domains/:domainId/courses/:courseId/plan-proposals/s3-model`
est désactivé dans le lanceur normal. Le pilote de test exige une API
construite avec `s3ModelPreviewEnabled: true`, un port S3 explicite et un
service S3 qui a activé le mode modèle et injecté un générateur. Aucune
configuration de fournisseur ni interface utilisateur n’est activée.

Le POST n’accepte que `sourceIds`, `targetLevel` et
`authorizeSourceText: true` pour la demande en cours. L’autorisation ne
se propage ni aux aperçus suivants ni au mode simulé. Le transport
boucle locale exige le marqueur de réponse `model`; il ne se replie
jamais sur la simulation. Les sources sont celles préparées et choisies
explicitement, et les artefacts S2 simulés ne sont pas transmis. La
sortie conserve les contrôles de version et de provenance, n’enregistre
aucun plan et ne fournit aucun identifiant d’adoption. Les tests
injectent un générateur factice et n’appellent aucun fournisseur réel.

Dans le navigateur, les contrôles du pilote restent masqués tant que le serveur
ne les annonce pas. Le périmètre et le niveau sont affichés avant l’envoi.
Changer la sélection, annuler ou fermer le panneau annule la confirmation ;
chaque aperçu exige une nouvelle action explicite. Le résultat en lecture seule
n’est ni enregistré dans le navigateur, ni intégrable au cours. Le scénario
Chrome active le pilote uniquement dans une instance isolée et utilise
un générateur factice.
