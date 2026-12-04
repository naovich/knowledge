# Pilote Knowledge : importer et relire un PDF

Premier parcours web de Knowledge (E2-US02 et E2-US03). Knowledge conserve le PDF d’origine et la réponse structurée. S1 reste responsable de l’extraction et des références. Le pilote ne dépend pas de S2 et n’envoie rien à un fournisseur IA en mode d’extraction syntaxique.

## Périmètre du pilote

- Exécuter uniquement sur une machine de développement de confiance. Pas de compte utilisateur ni de déploiement public. Le contexte de source est une séparation fonctionnelle, pas une autorisation de sécurité.
- Conserver les données de travail dans un répertoire privé hors Git. Les tests emploient un répertoire neuf et des PDF synthétiques. Ne pas importer de PDF réels dans la suite automatisée.
- Le stockage de pilote ne préjuge pas du choix d’une base, d’un stockage objet ou d’un service d’authentification pour une installation partagée. Les applications mobiles et desktop prévues au backlog sont hors de cette première tranche.

## Exécuter

Installer Node 24, pnpm et Poppler. Depuis le dépôt S1, démarrer S1 sur le loopback en port `4331` avec sa configuration locale. Si l’environnement demande une clé pour initialiser le SDK, utiliser l’environnement de validation approuvé ; aucun secret ne doit être copié dans Knowledge.

Dans ce dépôt :

~~~sh
pnpm install --frozen-lockfile
pnpm dev:api       # terminal A : 127.0.0.1:4320, S1 attendu sur 4331
pnpm dev:web       # terminal B : 127.0.0.1:5173, proxy /api
~~~

Ensuite, ouvrir Knowledge, choisir un PDF et vérifier que le fichier d’origine, les blocs citables et leurs pages restent disponibles après un rechargement. Un résultat partiel garde ce que S1 a pu produire. Si S1 est temporairement indisponible, le fichier d’origine reste disponible pour retenter la préparation.

## Vérifier

~~~sh
pnpm typecheck
pnpm build
pnpm test
~~~

Le scénario d’acceptation utilise uniquement des adresses loopback. Les tests de CI restent autonomes, sans clés S1/S2, fournisseur payant, ni dépôts privés supplémentaires. La validation d’intégration réelle se fait séparément avec un clone S1 et des documents synthétiques.

## Résumé optionnel avec S2

Le pilote ne génère jamais de résumé à l’import. Pour les essais locaux, lancer
le module S2 en mode isolé, sans fournisseur IA, puis démarrer l’API Knowledge
avec `KNOWLEDGE_S2_PORT=4332 KNOWLEDGE_S2_MODE=mock pnpm dev:api` (adapter seulement
le port S2 si nécessaire). Sans `KNOWLEDGE_S2_PORT`, la génération est désactivée.
Le résultat de test est explicitement indiqué comme simulé. Le mode `llm`,
si tu le configures, ne doit être utilisé que pour les textes que le fournisseur
configuré est autorisé à traiter. Le fichier original n’est pas envoyé à S2.

## Sources locales supplémentaires

- Word : `.docx` avec Pandoc côté S1 ; pour un ancien `.doc`, le convertir d’abord en DOCX.
- Audio et vidéo : WAV PCM et MP4 autonome avec piste vidéo, 25 Mio au maximum.
  Le format doit pouvoir être transcrit par les outils natifs de S1 (FFmpeg et
  Whisper local). Les repères ne sont affichés que si S1 peut les fournir.
- Images : PNG ou JPEG, 8 Mio et 16 mégapixels au maximum (8 192 pixels par
  côté). Tesseract côté S1 reconnaît le texte ; il n’interprète pas un schéma.
  Sans sortie OCR, l’image originale reste consultable.

Les tests emploient uniquement des fichiers fictifs et une instance jetable.
Pour vérifier l’OCR réel sur macOS si Tesseract ne parvient pas à ouvrir un
fichier de travail, utiliser un répertoire temporaire dont le chemin est
canonique lors du lancement de S1.
