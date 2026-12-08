# Pilote local : QCM simulé sourcé

Le format est désactivé par défaut. Il reste séparé du mode Adaptatif et ne remplace jamais une flashcard ou une mise en ordre.

Pour essayer en local, lancer S3 puis Knowledge API avec `KNOWLEDGE_S3_QUIZ_MOCK=1` et le même `KNOWLEDGE_S3_PORT` explicite (sur loopback). Ne définir aucune clé de modèle : ce pilote ne contacte aucun fournisseur.

1. Intégrer un plan S3 simulé ayant une section attestée par un passage préparé. Ajouter à cette section une notion utilisable en révision.
2. Dans **Révision**, choisir cette notion puis **QCM simulé**. Sélectionner explicitement un passage attesté et passer par le récapitulatif.
3. Démarrer, choisir une proposition, puis valider. Le corrigé affiche les explications, les blocs cités et une piste de révision. La réponse figure dans l’historique ; une réponse juste ne calcule aucun score de maîtrise.

Le pilote vérifie la reconnaissance littérale d’un extrait (pas la génération pédagogique d’un vrai modèle). Le corrigé et le texte envoyé à S3 restent côté serveur avant la réponse. Si le cours change de manière pertinente pendant la génération ou que le passage est périmé, la préparation est refusée. Aucun mode automatique ni repli silencieux.
