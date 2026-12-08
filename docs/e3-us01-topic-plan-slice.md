# E3-US01 — première tranche : aperçu S3 mock depuis un sujet

## Statut

Cette tranche **ne termine pas E3-US01**. Elle rend utilisable, dans le panneau de plan d’un cours existant, un aperçu de plan à partir d’un sujet, d’un objectif et d’un niveau cible explicites, sans aucune source. Le résultat vient du vrai service S3 mock local, via le transport loopback déjà autorisé. Il est toujours présenté comme **« S3 mock — pas une IA »** et comme une simulation en lecture seule.

## Parcours livré

1. Ouvrir un domaine, un cours, puis « Préparer un plan depuis des sources ».
2. Dans la sous-section « Préparer un plan depuis un sujet », saisir un sujet (3 à 200 caractères, une ligne), un objectif (10 à 1000 caractères) et choisir explicitement un niveau cible.
3. Lancer « Prévisualiser depuis ce sujet ». Une demande en cours peut être annulée ; l’aperçu précédent est alors conservé.
4. Relire l’aperçu : chaque étape porte « Origine : générée sans source par S3 mock ». Aucune référence, page ni lien de source n’est affiché, car aucun n’existe.
5. Modifier localement le titre, les modules et les étapes. Ces modifications ne sont pas conservées et ne sont jamais intégrées. Régénérer un aperçu modifié demande confirmation.
6. Régénérer avec les mêmes paramètres ou supprimer l’aperçu.

Le parcours multisource existant (prévisualisation déterministe, aperçu S3 mock depuis des sources, intégration confirmée) est inchangé et reste à côté.

## Contrat et route

- Contrat dédié topic-only v2 : `topic` et `objective` obligatoires, `sources` vide, sur `/learning/topic-preview`. Le contrat source v1 exige toujours une source et ne change pas. Avec un registre de sources vide, la validation existante refuse toute provenance `source`, tout avertissement portant un `sourceId` et toute entrée `unusableSources`. Voir le README du paquet.
- Service S3 mock : une requête sans source renvoie un plan déterministe dont tous les blocs sont `generated_without_source`. La sortie depuis des sources est inchangée.
- `POST /api/domains/:domainId/courses/:courseId/plan-proposals/s3-mock/topic` :
  - n’accepte que `{topic, objective, targetLevel}` en JSON (8 Kio max) ; tout autre champ, dont `sourceIds` ou du texte, est refusé ;
  - vérifie que le cours appartient au domaine (`404` sinon) ;
  - envoie à S3 exactement `{contractVersion, task, targetLevel, topic, objective, sources: []}` avec `x-execution-mode: mock`, et exige `X-Knowledge-S3-Mode: mock` en réponse ;
  - valide la réponse contre la requête soumise, puis vérifie de nouveau que tous les blocs sont générés. Une réponse inconnue, invalide, sans marqueur mock, en erreur ou hors délai donne `502`, `503` ou `504`, sans aperçu ;
  - répond par une proposition neutre (`proposalKind: s3-mock-topic-preview`, `readOnly: true`, `origin: generated_without_source`), sans `sourceIds`, `refs`, `adoption`, `proposalId` ni `draftId`. Rien n’est enregistré : l’aperçu ne peut donc pas passer par la route d’application ;
  - renvoie `503 S3_DISABLED` sans `KNOWLEDGE_S3_PORT`. Le GET de capacité existant pilote l’état désactivé du bouton.

Le navigateur refuse aussi toute réponse dont la forme n’est pas exactement fermée : champ en trop, provenance non générée, autre cours, autre niveau ou autre sujet.

## Vérification

- `pnpm -r --if-present typecheck` : réussi (4 paquets).
- `pnpm test` : contrat 15/15, S3 62/62, API 174 réussis + 4 intégrations natives optionnelles ignorées, web 30 + 13 ; contrôles 2/2.
- `apps/api/test/s3-topic-plan.test.ts` : vrai S3 mock en loopback, bornes, contexte, méthode, désactivation, corps envoyé, réponses invalides et délai, absence de mutation, aucune fuite de source de bibliothèque.
- `tests/topic-plan.mjs` (suite d’acceptation étendue, ou `KNOWLEDGE_ACCEPTANCE_TOPIC_PLAN_ONLY=1`) : parcours navigateur sur sujets synthétiques. `KNOWLEDGE_BROWSER_CHANNEL=chrome` permet de lancer le canal Google Chrome installé.

## Reste à faire avant de clore E3-US01

- **S3 réel** : la génération repose sur le mock déterministe. Il faut un fournisseur approuvé derrière le port modèle (consentement, quotas, coûts, observabilité), des critères de qualité et une évaluation montrant que le niveau cible est réellement respecté pédagogiquement. Le mock ne fait que reprendre le niveau dans ses libellés.
- **Sujet trop vague** : le cas limite « l’IA demande une précision » n’est pas traité. Seules des bornes de longueur existent. Il faut un signal de contrat (par exemple un code d’avertissement ou un résultat de clarification) et son interface.
- **Intégration** : valider ou intégrer le plan dans la structure n’est pas proposé. L’adoption E3-US03 sait déjà conserver un chapitre `generated_without_source`, mais `buildS3CourseAdoptionCandidate` exige un corpus d’au moins une source et des versions préparées. Il faut donc un chemin d’adoption sans source, avec confirmation explicite, contrôle des révisions et marquage « connaissance générée » persistant, puis l’enregistrement de la proposition côté serveur.
- **Masquer et mode automatique** : les actions « masquer » et la notification des ajouts en mode automatique ne sont pas couvertes.
- **Persistance des brouillons** : elle est volontairement absente. La conservation serveur des aperçus et de leurs modifications reste à définir avec le chantier PostgreSQL.
- **Sujet combiné à des sources** : le ticket mentionne « sujet ou corpus ». Combiner un sujet et des sources dans une même demande, avec une provenance mixte, n’est pas branché ici.
- **Gouvernance du contrat** : l’élargissement reste dans `contractVersion: "1"`. Le responsable du contrat doit l’entériner, ou demander un passage en `"2"`.
