# API PDF Knowledge : pilote local

Node.js 24 et `pnpm --filter @knowledge/api dev`. L’API écoute exclusivement
sur `127.0.0.1`, en HTTP. Ce pilote n’est pas destiné à une exposition réseau
ni à un déploiement multi-utilisateur.

| Variable serveur | Valeur par défaut |
| --- | --- |
| `KNOWLEDGE_API_PORT` | `4320` |
| `KNOWLEDGE_S1_PORT` | `4331` |
| `KNOWLEDGE_WEB_PORT` | `5173` |
| `KNOWLEDGE_DATA_DIR` | `.knowledge-data` à la racine du dépôt |

Le proxy Vite doit viser le port API avec `changeOrigin: true`. La passerelle
serveur n’accepte qu’un port S1 local, sans URL fournie par le client, toujours
vers `POST /v1/document/prepare`, mode natif, multipart et segmentation
syntaxique. Le contexte est conservé dans Knowledge, jamais transmis à S1.
Aucune clé de fournisseur n’est nécessaire à Knowledge pour ce parcours.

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
