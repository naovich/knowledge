# E6-US02 · Vrai/faux de révision (pilote local)
Active `KNOWLEDGE_S3_TRUE_FALSE_MOCK=1` dans les processus S3 et API, en configurant le port de S3 dans les deux via `KNOWLEDGE_S3_PORT`. La valeur par défaut reste désactivée. Puis choisis une notion avec deux passages distincts attestés dans l’origine de sa section ou de son chapitre et sélectionne **Vrai/faux simulé**. La question ne commence qu’après « Démarrer ».

Le pilote compare une citation à un passage du cours, pas une affirmation de connaissance générée. Après un choix et une justification, il révèle le passage et l’explication ; la justification est enregistrée, pas évaluée. La tentative ne mesure pas la maîtrise et n’alimente pas le rappel espacé par assimilation aux flashcards. Les réponses déjà enregistrées sont conservées ; une justification non envoyée n’est pas reprise après une pause.

Pas de fournisseur externe. La sélection est gardée si les sources ont changé ou sont insuffisantes. Le contrôle de vérité des affirmations pédagogiques et leur adaptation au niveau restent hors pilote.

Dans le mode **Adaptatif**, le même opt-in permet une question sourcée simulée au maximum par séance, pour la première notion éligible sans procédure numérotée : vrai/faux sur deux passages ou QCM sur un passage unique si le pilote QCM est aussi activé. Si les sources ou S3 ne sont pas disponibles, cette notion garde sa flashcard. Le filtre de session reste prioritaire : **Flashcards uniquement** ne produit jamais de vrai/faux.
