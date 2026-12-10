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

# E8 : enrichissement par l’IA via S4

Avec `KNOWLEDGE_S4_MODE` activé, la notion, chaque cours (« Enrichir ce cours par l’IA ») et chaque domaine (« Rechercher des informations pour ce domaine ») proposent des ajouts issus de recherches web, comparés aux notions existantes (jusqu’à 30, avec leur maîtrise).

- `POST /api/enrichments/search` `{ target: notion | course | domain, framing: { subject, scope?, level?, goal?, infoType: any | complement | update | example }, origin: manual | request | deepen | domain }`. Une demande libre (`request`) trop vague renvoie `422 FRAMING_REQUIRED` (E8-US13).
- `GET /api/enrichments?…` par notion, cours ou domaine ; `PATCH /api/enrichments/:id` (statut, texte, `newToReview`) ; `POST /api/enrichments/:id/integrate` (`notion` existante ou `section` pour une nouvelle notion) ; `POST /api/enrichments/:id/question` (S3).
- Chaque ajout porte sa décision (à ajouter, déjà étudié, à remplacer…), sa pertinence (lien, fraîcheur, fiabilité indicative, valeur pédagogique), les notions concernées et ses sources.
- Intégrer ajoute un sous-titre et un paragraphe à la notion, plus une ligne de source « Ajout IA » et les sources web. Masquer ou supprimer un ajout intégré retire ces blocs s’ils n’ont pas été modifiés entre-temps.

## E8-US03 : enrichissement programmé

`POST /api/enrichments/schedules` `{ target, framing, frequency: daily | weekly | monthly }`, `GET ?…` (même portée que les ajouts), `PATCH /:id` (`active`, `frequency`), `DELETE /:id?expectedRevision=`, `POST /:id/run`. L’API lance elle-même les programmes échus toutes les 15 minutes tant qu’elle tourne et que S4 est activé ; une recherche occupée, indisponible ou interrompue est retentée dans l’heure. Les trouvailles arrivent comme ajouts proposés (origine « Enrichissement programmé »).

## E8-US14 : tags des contenus enrichis

Pour un ajout intégré, `GET /api/enrichments/:id/tags` propose « Enrichissement IA » et un tag pour le sujet de la demande, comparés aux tags visibles de même libellé : un tag de même contexte est réutilisé, un homonyme d’un autre sens reste distinct, plusieurs correspondances demandent une fusion préalable. `POST /:id/tags` l’applique, `POST /:id/tags/remove` retire le lien (jamais un lien posé par l’apprenant lui-même). Masquer ou supprimer l’ajout retire aussi les tags qu’il a posés.
