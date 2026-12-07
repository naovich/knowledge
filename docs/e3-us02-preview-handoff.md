# E3-US02 — handoff de la première prévisualisation utilisable

## Statut

Cette tranche **ne termine pas E3-US02** et **ne fournit pas S3**. Elle rend testable, dans un cours existant, la préparation explicite d’un brouillon de plan depuis une ou plusieurs sources S1 prêtes.

Le résultat est étiqueté « prévisualisation déterministe, sans S3 ». Il reste séparé de la structure du cours et n’est jamais intégré silencieusement.

## Parcours livré

1. Ouvrir un domaine puis un cours.
2. Au besoin, suivre « Importer une source pour ce cours ». Le contexte domaine/cours est prérempli pour classer l’import, sans créer d’association persistante, et un retour rouvre le cours.
3. Ouvrir « Préparer un plan depuis des sources », puis choisir explicitement une ou plusieurs sources réutilisables marquées prêtes et un niveau cible.
4. Lancer la création de la prévisualisation.
5. Modifier le titre, les modules et les parties proposées.
6. Conserver explicitement le brouillon dans le stockage local du navigateur ou le supprimer.

Les sources partielles, vides ou en erreur sont visibles mais désactivées. Le compteur de sources locales illisibles est également signalé. Une source devenue indisponible entre la sélection et la lecture est exclue, désélectionnée et annoncée par son nom.

## Données et provenance

- Les détails S1 sont chargés seulement après l’action explicite.
- Les résultats S2 déjà stockés sont lus sans lancer d’analyse. Seuls les résultats mock non vides, significatifs et reliés à des blocs S1 vérifiés sont étiquetés mock ; un résultat LLM n’est jamais réétiqueté. Sinon la structure S1, puis les blocs S1, servent de repli.
- Chaque partie affiche le nom de la source, l’identifiant du bloc et la page lorsqu’elle est vérifiable.
- Aucune requête S3, aucun fournisseur externe et aucun document apprenant réel ne sont utilisés.

Le seam `proposeCoursePlan` accepte des artefacts préparés et retourne un `CoursePlanDraft`. Un futur adaptateur S3 vérifié pourra produire ce modèle, sans coupler l’interface aux appels S3.

## Frontières conservées

- Aucun changement dans `semantic-analysis.ts`, `server/main`, PostgreSQL ou le contrat S2.
- Aucun POST S2 n’est émis par ce parcours.
- Le stockage du brouillon est local au navigateur et isolé par identifiant de cours.
- Un brouillon modifié mais non conservé ne peut être remplacé par une nouvelle prévisualisation qu’après confirmation explicite.
- La structure cours/module/chapitre/section n’est jamais écrite par cette tranche.
- La navigation principale mène au portfolio des domaines et n’expose pas d’onglet Sources global. Les routes de lecture de source restent disponibles pour les liens de provenance.

## Vérification

- `pnpm --filter @knowledge/web build` : réussi.
- `pnpm --filter @knowledge/web typecheck` : réussi.
- `pnpm --filter @knowledge/web test` : réussi, 18 tests.
- `pnpm test` : les tests web et les tests API sans écoute réseau passent ; les tests ouvrant un port échouent dans le sandbox avec `listen EPERM 127.0.0.1`.
- `pnpm test:acceptance` : non exécutable dans le sandbox pour la même interdiction d’écoute loopback.

Le scénario `tests/course-plan.mjs`, branché dans la suite d’acceptation étendue, couvre depuis l’accueil le portail d’import et son retour sûr, l’absence d’onglet Sources, l’absence de génération à l’ouverture, une vraie proposition à deux sources avec locators limités au cours, la désélection nominative d’une source devenue indisponible, la provenance bloc, la reprise et la protection du brouillon après rechargement, le fallback de route vers les domaines, l’absence de POST sémantique et l’absence de mutation de structure. Il doit être exécuté dans un environnement autorisant les ports loopback.

## Reste à faire avant E3-US02

- Brancher un service S3 vérifié derrière le seam, avec contrat, erreurs et preuves de traçabilité.
- Définir la persistance serveur et la concurrence des brouillons avec le chantier PostgreSQL propriétaire ; ne pas promouvoir le stockage navigateur en modèle final.
- Définir puis implémenter une action d’intégration explicite et transactionnelle, avec aperçu des conflits et sans écrasement de structure.
- Reprendre l’opt-in S2 du chantier propriétaire lorsqu’il sera disponible ; cette tranche ne déclenche volontairement aucune analyse.
- Valider la qualité pédagogique multi-source et la réelle adaptation au niveau via S3. Ici le niveau est choisi et conservé, mais la proposition déterministe ne prétend pas contextualiser la pédagogie.
- Exécuter l’acceptance étendue sous Node 24 dans un environnement loopback autorisé.
