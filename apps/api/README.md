# API PDF Knowledge : pilote local

Node.js 24 et `pnpm --filter @knowledge/api dev`. L’API écoute exclusivement
sur `127.0.0.1`, en HTTP. Ce pilote n’est pas destiné à une exposition réseau
ni à un déploiement multi-utilisateur.

| Variable serveur | Valeur par défaut |
| --- | --- |
| `KNOWLEDGE_API_PORT` | `4320` |
| `KNOWLEDGE_S1_PORT` | `4331` |
| `KNOWLEDGE_REVISION_PHOTO_OCR` | `0` (désactivé) |
| `KNOWLEDGE_S2_PORT` | `4332` |
| `KNOWLEDGE_S2_MODE` | `mock` |
| `KNOWLEDGE_S3_PORT` | aucune — S3 désactivé |
| `KNOWLEDGE_WEB_PORT` | `5173` |
| `KNOWLEDGE_DATA_DIR` | `.knowledge-data` à la racine du dépôt |

Génération réelle par l’IA via S3 (chaque option vaut `1`, exige `KNOWLEDGE_S3_PORT`,
et doit aussi être posée sur S3 avec `KNOWLEDGE_S3_MODEL_MODE=1` et une clé de fournisseur) :
`KNOWLEDGE_S3_MODEL_PREVIEW` (plan depuis des sources), `KNOWLEDGE_S3_TOPIC_MODEL` (plan depuis un sujet),
`KNOWLEDGE_S3_QUIZ_MODEL`, `KNOWLEDGE_S3_OPEN_QUESTION_MODEL`, `KNOWLEDGE_S3_TRUE_FALSE_MODEL`,
`KNOWLEDGE_S3_FLASHCARD_MODEL`, `KNOWLEDGE_S3_ANSWER_FEEDBACK_MODEL` (correction des réponses écrites),
`KNOWLEDGE_S3_TUTOR_MODEL` (assistant d’une notion), `KNOWLEDGE_S3_CHAPTER_WRITING_MODEL`
(écriture des chapitres : les passages du document de chaque section sont envoyés), `KNOWLEDGE_S3_ENRICHMENT_MODEL`
(exemples, fiche, cas pratique, exercice guidé et cours d’une notion) et `KNOWLEDGE_S3_BOSS_MODEL`
(boss de chapitre : QCM exigeant sur les notions du chapitre, corrigé par l’API, 80 % pour le vaincre, rien n’est enregistré).
Aucune n’est utilisée en séance adaptative.

Le proxy Vite doit viser le port API avec `changeOrigin: true`. La passerelle
serveur n’accepte qu’un port S1 local, sans URL fournie par le client, toujours
vers `POST /v1/document/prepare`, mode natif, multipart et segmentation
syntaxique. Le contexte est conservé dans Knowledge, jamais transmis à S1.
Aucune clé de fournisseur n’est nécessaire à Knowledge pour ce parcours.

## Proposition de plan S3 mock : activation explicite

S3 reste désactivé tant que `KNOWLEDGE_S3_PORT` n’est pas fourni au processus
API. Lorsqu’il est présent, Knowledge appelle exclusivement
`http://127.0.0.1:<KNOWLEDGE_S3_PORT>/learning/contextualize`, après un clic
explicite dans le cours. L’API n’accepte du navigateur que `sourceIds` et
`targetLevel` : texte, blocs, versions SHA-256 et éventuels artefacts S2 mock
validés sont relus depuis l’état persisté. Aucun POST S2 ni fournisseur n’est
déclenché par cette action.

La réponse doit porter `X-Knowledge-S3-Mode: mock`. Son absence, une provenance
inconnue, un niveau différent ou une source modifiée font refuser toute la
proposition. Le résultat reste une prévisualisation « S3 mock — pas une IA »,
modifiable mais séparée du brouillon déterministe et de sa route d’intégration.

```sh
# API seule : S3 reste désactivé
pnpm --filter @knowledge/api dev

# Activation volontaire d'un service S3 mock déjà lancé sur loopback
KNOWLEDGE_S3_PORT=4333 pnpm --filter @knowledge/api dev
```

## Exécution S2 : mock local, LLM explicite ou arrêt

`KNOWLEDGE_S2_MODE` est une configuration exclusivement serveur. Les valeurs
acceptées sont `mock` (défaut), `llm` et `off`. Le navigateur ne peut ni choisir
ni remplacer ce mode. En `mock` et `llm`, Knowledge appelle uniquement le S2
local sur `http://127.0.0.1:<KNOWLEDGE_S2_PORT>/v1/semantic/analyze` et transmet
le mode dans `x-execution-mode`. Le corps reste celui du contrat S2 déployé :
`document` préparé et `options.outputs`. Quand l'utilisateur choisit une cible
de longueur, Knowledge transmet aussi cette préférence dans
`options.summary.length` (`source_percent`, `characters` ou `words`, avec la
tolérance demandée). Sans cible, le corps envoyé reste strictement identique au
parcours existant. Les options propres à l’interface Knowledge ne sont jamais
injectées dans ce contrat.

- `mock` demande à S2 son modèle fictif/local et ne doit contacter aucun
  fournisseur externe ; c’est le mode de développement par défaut.
- `llm` autorise S2 à utiliser le fournisseur qu’il configure lui-même.
  Knowledge ne lit ni clé ni secret fournisseur. Avant chaque génération,
  l’interface avertit que le texte préparé pourrait être envoyé à ce
  fournisseur. Le POST Knowledge doit contenir
  `{"authorizePreparedTextTransmission":true}` : cette autorisation vaut pour
  cette action seulement. Sans elle, l’API refuse avant d’appeler S2.
- `off` désactive explicitement l’analyse S2 et n’exige pas de port S2.

Une lecture `GET` ne déclenche jamais de génération. Il n’existe ni génération
automatique, ni bascule silencieuse de `mock` vers `llm`, ni fallback vers un
fournisseur externe. Les échecs conservent le dernier résultat valide. Les
résultats portent leur `executionMode`, gardent leurs citations vers les blocs
S1 et sont isolés dans des caches privés distincts :
`semantic-analysis/mock` et `semantic-analysis/llm`. Les caches mock du lot
précédent restent lisibles et sont réécrits dans le nouveau cache au prochain
résultat valide ; ils ne peuvent jamais être repris comme résultats LLM.
La cible normalisée et sa tolérance sont enregistrées avec le résumé auquel
elles ont réellement servi. Une nouvelle demande échouée conserve donc l'ancien
résultat avec son ancienne cible, sans le présenter comme une réponse à la
nouvelle demande. Les limites supplémentaires renvoyées par S2, notamment un
éventuel écart de longueur, sont affichées comme avertissements S2.

Exemples de démarrage (configuration de processus, sans fichier `.env`) :

```sh
# Défaut local fictif
KNOWLEDGE_S2_MODE=mock pnpm --filter @knowledge/api dev

# S2 décide du fournisseur et de son faux ou vrai modèle ; Knowledge n'en lit aucun secret
KNOWLEDGE_S2_MODE=llm pnpm --filter @knowledge/api dev

# Analyse sémantique indisponible
KNOWLEDGE_S2_MODE=off pnpm --filter @knowledge/api dev
```

## Persistance PostgreSQL domaines et cours (E15-US14, lot 2)

La première tranche PostgreSQL couvre ensemble les domaines et les cours. Ce
périmètre conserve la relation parent/enfant dans une même base : la table des
cours possède une clé étrangère vers les domaines, avec suppression restreinte,
et une contrainte d’unicité sur le nom normalisé d’un cours dans son domaine.
Les révisions optimistes et les conflits de noms gardent les mêmes réponses API
que le pilote fichier. Les URLs et les corps HTTP ne changent pas.

Le pilote fichier reste le choix par défaut. PostgreSQL n’est activé que si les
deux variables serveur suivantes sont fournies explicitement :

```sh
KNOWLEDGE_DATA_DIR=/chemin/vers/un/nouveau-dossier-vide \
KNOWLEDGE_STORAGE_DRIVER=postgres \
KNOWLEDGE_POSTGRES_URL='postgresql://knowledge:mot-de-passe@127.0.0.1/knowledge' \
pnpm --filter @knowledge/api start
```

Une URL PostgreSQL sans `KNOWLEDGE_STORAGE_DRIVER=postgres` est refusée pour
éviter un basculement ambigu. L’API ne journalise pas l’URL. Les migrations SQL
versionnées de `migrations/` sont appliquées au démarrage sous verrou PostgreSQL,
dans une transaction. Leur empreinte est enregistrée dans
`public.knowledge_schema_migrations` ; modifier une migration déjà appliquée
fait échouer le démarrage.

Ce lot ne copie, ne supprime et ne transforme aucune donnée utilisateur du
pilote fichier. Pour activer PostgreSQL, indiquez un nouveau dossier vide ;
l’API refuse les répertoires déjà peuplés et marque le nouveau dossier comme
réservé au pilote PostgreSQL pour empêcher un retour accidentel au pilote
fichier. Conservez ensemble ce dossier et la base associée. Les snapshots
`domains/` et `courses/` existants restent intacts.
Les sources, structures de cours, notions, liens et tags restent sur le pilote
fichier. Cette coexistence est bornée : ces stores vérifient toujours le domaine
et le cours parents via les stores PostgreSQL, et aucune suppression de domaine
ou de cours n’est exposée actuellement. Une migration de données vérifiée sera
nécessaire avant de basculer une installation fichier déjà peuplée.

Le test d’intégration n’utilise jamais une base applicative existante. Il reçoit
uniquement une URL d’administration, crée une base `knowledge_test_<uuid>`, y
applique les migrations avec des fixtures synthétiques, vérifie concurrence,
révisions, unicité et clé étrangère, puis détruit cette base. GitHub Actions
exécute ce test dans une instance PostgreSQL 17 éphémère, sans secret ni
connexion à une base utilisateur. Pour le lancer sur une fixture locale :

```sh
KNOWLEDGE_TEST_POSTGRES_ADMIN_URL='postgresql://postgres:mot-de-passe@127.0.0.1/postgres' \
pnpm --filter @knowledge/api test:postgres
```

## Contrôle avant migration PostgreSQL (E15-US14)

Sur une **copie privée et arrêtée** d’une installation fichier, vérifie d’abord
les domaines et les cours sans ouvrir de base PostgreSQL ni modifier la copie :

```sh
pnpm --filter @knowledge/api postgres:preflight --data-dir /chemin/absolu/vers/la/copie
```

Le rapport contient seulement des nombres et des codes de blocage. Il vérifie
notamment les fichiers privés, la relation domaine-cours, les identifiants,
les révisions et les doublons. Les sources, la structure, les notions, les
notes et les autres données ne sont ni ouvertes ni migrées. Un résultat
favorable prépare uniquement la tranche domaines/cours ; il n’autorise pas
un basculement de l’application.

## Espace local PostgreSQL (E15-US14)

Sur un nouveau pilote PostgreSQL, le nom de « Mon espace », sa date de création
et sa révision sont conservés dans la base. Il s’agit toujours d’un espace
monoposte : aucun compte ni nouvelle séparation multi-utilisateur.

Un espace déjà enregistré sur disque reste sur disque : aucun transfert
automatique. Si un espace est présent à la fois sur disque et dans la base, le
démarrage est refusé pour éviter de masquer une des versions. Garde la même
paire dossier de données/base et arrête l’ancienne instance avant la mise à
jour. Les autres données du pilote fichier ne sont pas modifiées.

## Préférences d’apprentissage PostgreSQL (E15-US14)

Sur un nouveau pilote PostgreSQL, les préférences d’apprentissage sont
conservées dans la base. Leur API et leurs contrôles de révision sont inchangés.
Les préférences déjà sur disque y restent. Si les deux stockages contiennent
des préférences, le démarrage est refusé pour éviter de masquer une version.

## Marques de lecture PostgreSQL (E15-US14)

Sur un nouveau pilote PostgreSQL, seules les déclarations explicites
« lu » et « non marqué » et leur historique sont stockés en base par ce lot.
Elles ne mesurent ni la compréhension ni la maîtrise. La notion elle-même
reste dans le dossier du pilote fichier. Les vérifications de rattachement
et les contrôles de révision de l’API sont inchangés.

Si le pilote hybride possède déjà un historique fichier, il continue à
utiliser le dossier fichier des marques, sans transfert automatique.
Un historique présent des deux côtés bloque le démarrage sans choisir ni
effacer de version. Gardez ensemble le dossier et la base et arrêtez
l’ancienne instance avant la mise à jour.

## Socle Fastify et couverture OpenAPI (E15-US14, lot 1)

Fastify porte désormais le serveur HTTP. Le contrat source est
`src/openapi/api.openapi.yaml` et `fastify-openapi-glue` enregistre directement
les quatre lectures `GET` de santé, liste, détail et original. Le téléchargement
de l’original reste un flux Node sans mise en mémoire par Fastify.

Le contrat décrit aussi les imports PDF, DOCX et texte ainsi que la relance de
préparation. Ces quatre opérations portent temporairement
`x-no-fastify-config: true` : elles passent par l’adaptateur de route brute de
Fastify pour conserver les limites calculées en octets, le multipart strict,
les codes d’erreur historiques, les compteurs de concurrence et la détection
des transferts interrompus. Les routes domaines, cours, structure, notions,
liens et tags utilisent le même adaptateur de compatibilité et ne sont pas
encore couvertes par ce premier contrat OpenAPI. Elles restent toutes exposées
avec leurs URLs et réponses existantes ; leur migration contractuelle est hors
de ce lot.

`makeApi()` continue de retourner un `node:http.Server` prêt à écouter, afin de
ne pas casser le test runner et les fixtures existantes. `buildApi()` expose
l’instance Fastify aux tests de contrat sans ouvrir de port.

Les réponses restent émises par le gestionnaire HTTP historique : les schémas
de réponse OpenAPI documentent ce comportement, sans validation ni sérialisation
Fastify à l’exécution. Les tests comparent les routes et réponses observées au
contrat. Le transport conserve les limites du serveur Node 24 précédent
(en-têtes : 16 Kio / 60 s ; requête : 300 s ; keep-alive : 5 s). Les erreurs
rejetées par le parseur HTTP avant que le gestionnaire ne soit appelé peuvent
être produites directement par le serveur, sans enveloppe JSON Knowledge.

- `GET /api/health` vérifie la disponibilité locale de l’API.
- `POST /api/sources` accepte exactement un fichier PDF de 25 Mio au plus et
  un contexte texte facultatif de 2 000 caractères. Une réponse 201 signifie
  que l’original est enregistré, pas que l’extraction a réussi.
- `GET /api/sources` lit uniquement les métadonnées (`prepared: null`).
  Les détails sur `GET /api/sources/:id` incluent la préparation complète.
  Si une métadonnée est manquante ou corrompue, la liste fournit les autres
  sources et indique le nombre indisponible.
- `GET /api/sources/:id/original` sert les octets du PDF original.
- `POST /api/sources/:id/prepare`, sans corps, relance S1 sur le PDF déjà
  enregistré. Le fichier et l’identifiant ne sont pas remplacés.
- Les états sont `ready` (texte disponible), `partial` (texte et limites),
  `empty` (pas de texte exploitable) et `error` (S1 indisponible ou en erreur).
  Un PDF accepté demeure consultable quels que soient ces états. Un échec de
  relance conserve aussi la dernière préparation lisible.

Les fichiers sont nommés sur disque par UUID, sans reprendre les chemins
utilisateur. Le répertoire est privé (mode 0700 sur macOS/Linux) et les PDF et
métadonnées sont écrits en mode 0600. Les renames rendent visibles ensemble
l’original et l’enregistrement initial, puis chaque nouvelle métadonnée, qui
pointe vers une version complète du résultat. Le démarrage migre les anciens
enregistrements PDF avant la première requête, puis la liste ne lit plus
les résultats lourds.
Le traitement OCR des scans n’est pas activé dans ce parcours de base.

## Vérification

`pnpm --filter @knowledge/api test` lance les tests HTTP isolés avec PDF fictif,
fournisseur S1 de test et répertoires temporaires. Pour le parcours natif, faire
tourner S1 avec Poppler (par exemple `HOST=127.0.0.1 PORT=4431 npm start`
depuis le dépôt S1 construit), puis lancer
`KNOWLEDGE_TEST_S1_PORT=4431 pnpm --filter @knowledge/api test`. Le test vérifie
l’extraction réelle, la page du bloc et l’égalité octet pour octet de l’original.

## Texte brut (E2-US01)

`POST /api/sources/text` accepte `{"text":"…","title":"…","context":"…"}`
en JSON UTF-8. `title` et `context` sont facultatifs. Un texte vide ou mal
encodé est refusé ; taille maximale 512 Kio pour le contenu UTF-8. Les espaces,
sauts de ligne et caractères collés sont conservés sans normalisation dans
l’original, distinct de la préparation. `kind: "text"` distingue ces sources ;
un enregistrement sans `kind` est toujours traité comme un PDF.

La préparation transmet le texte et son titre à S1 en JSON local. Le contexte
reste dans Knowledge et n’est pas envoyé à S1. Les blocs conservent leurs
identifiants S1 et, quand disponibles, leurs coordonnées dans le texte préparé.
L’original se consulte sur le même lien `/original`, en
`text/plain; charset=utf-8` et sans interprétation HTML. Une réponse partielle,
vide ou en erreur n’efface pas le texte ; `/prepare` peut réessayer sur la
même source.

## Stockage des notions dans le pilote local

Un seul processus API doit écrire dans un répertoire Knowledge donné. Les
modifications de notions vérifient la révision courante et remplacent le
fichier de section avec un renommage atomique ; cela ne garantit pas la
persistance du dernier renommage après une coupure de courant. Si une section
est signalée illisible, conserver une copie du répertoire avant toute
intervention : le pilote n’écarte pas et ne réécrit pas silencieusement les
notions qu’il ne peut plus lire.

## Filtrer les contenus par tag (E1-US11)

`GET /api/tags/:tagId/contents`, sans paramètre ni corps, répond
`{tag, items:[{target, name, context}], total, complete, limitation}`.
Le filtre porte sur l’identifiant exact du tag, jamais sur son libellé : deux
tags homonymes donnent des résultats distincts. `target` reprend le `TagTarget`
existant avec les identifiants exacts nécessaires pour ouvrir le contenu ;
`context` liste les ancêtres `{kind,id,name}` du domaine au parent direct (vide
pour un domaine). Les associations ne stockant que `kind` et `targetId`, la
hiérarchie est résolue à chaque appel depuis les stores domaines, cours,
structure et notions ; seule une correspondance exacte type + identifiant est
retenue et un élément absent de la bibliothèque active est simplement omis.
La lecture s’arrête dès que tous les identifiants sont trouvés. Elle est bornée
(500 contenus, 2 000 lectures de stores) : si une borne est atteinte,
`complete` vaut `false` et `limitation` donne le code et le message, au lieu
d’une troncature silencieuse. `total` compte les éléments renvoyés. Aucun état
de maîtrise n’est exposé, aucune donnée n’est écrite et aucun fournisseur
externe n’est appelé. Un tag inconnu ou supprimé répond `404 TAG_NOT_FOUND` ;
un tag sans contenu répond `items: []`, `total: 0`.


## Transcription locale d’une photo en révision

Dans une question ouverte ou un cas pratique, la transcription est désactivée par défaut. Pour l’essayer, lance une instance locale de S1 en mode natif avec Tesseract disponible, puis lance l’API Knowledge avec un port S1 explicite :

```sh
KNOWLEDGE_REVISION_PHOTO_OCR=1 KNOWLEDGE_S1_PORT=4331 pnpm dev:api
```

La sélection d’une photo n’envoie rien. Seul le bouton « Envoyer à S1 et transcrire localement » envoie la photo au port S1 local, sans mode modèle. Compare ensuite le brouillon à la copie, corrige les chiffres ou signes si besoin et valide le texte avant de l’utiliser. Knowledge n’enregistre pas la photo : seul le texte que tu soumets est ajouté à la réponse. Cette option ne corrige pas la réponse, ne donne aucun score et n’active ni la correction simulée ni un fournisseur externe.
