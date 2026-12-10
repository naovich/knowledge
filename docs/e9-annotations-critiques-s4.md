# E9 et E11-US08 : annotations critiques via S4

Knowledge compare le texte d’une notion ou d’un chapitre de livre à des sources web récentes grâce au service S4 (`naovich/s4-research-critique-api`). Rien n’est modifié automatiquement : chaque constat devient une annotation proposée que l’apprenant valide, ignore, archive ou transforme en question de révision.

## Activer en local

1. Lancer S4 (port 4334 par défaut) avec `TAVILY_API_KEY` et la clé du fournisseur LLM (par exemple `LLM_PROVIDER=deepseek LLM_MODEL=deepseek-flash DEEPSEEK_API_KEY=…`).
2. Lancer l’API Knowledge avec `KNOWLEDGE_S4_MODE=llm` (ou `mock` pour des résultats simulés sans clé) et, si besoin, `KNOWLEDGE_S4_PORT`.
3. Pour « Transformer en question de révision » (E9-US07), lancer S3 avec `KNOWLEDGE_S3_MODEL_MODE=1` et activer `KNOWLEDGE_S3_OPEN_QUESTION_MODEL=1` sur S3 et l’API.

`KNOWLEDGE_S4_MODE` vaut `off` par défaut : les boutons restent masqués et aucune requête web n’est faite.

## Routes

- `GET /api/critical-annotations/capability` : `{ enabled, mode, questions }`.
- `GET /api/critical-annotations?domainId&courseId&sectionId&notionId` (une notion), `?domainId&courseId` (un cours, E9-US06), `?sourceId[&partId]` (un livre).
- `POST /api/critical-annotations/check` `{ intent: check_freshness | detect_contradictions, target }` : E9-US01 (pratiques anciennes), E9-US02 (contradictions et nuances), E11-US08 (chapitre de livre).
- `PATCH /api/critical-annotations/:id` `{ status, expectedRevision }` : proposée, validée, ignorée, archivée (E9-US05).
- `POST /api/critical-annotations/:id/question` `{ expectedRevision }` : question de révision écrite par S3 (E9-US07).

## Règles

- Seuls les 8 000 premiers caractères sont envoyés ; la coupure est signalée dans les limites.
- Les extraits web ne sont pas stockés ; seules l’URL, le titre, la date, le type et la fiabilité indicative de chaque source le sont.
- Un même passage avec le même type n’est jamais proposé deux fois. Au plus 60 annotations actives par contenu (les ignorées et archivées ne comptent pas) et 2 000 au total ; au-delà, les plus anciennes ignorées ou archivées sont supprimées en premier.
- Une notion déplacée garde ses annotations (elles suivent l’identifiant de la notion). Après une nouvelle préparation d’un livre, le passage est relié à nouveau lors de la vérification suivante.
