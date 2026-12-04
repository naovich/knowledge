# Protection locale des analyses S2 explicites (prérequis E15-US08)

Le serveur Knowledge partage une petite fenêtre glissante de tentatives entre
les demandes explicites de résumé de source, de résumé de passage et de notions
candidates, uniquement en mode S2 `llm` configuré. Elle ne s'applique ni à S1,
ni aux lectures des résultats enregistrés, ni aux tests et traitements en mode
`mock`. Les demandes invalides ne consomment pas de place. Les envois tentés
comptent même si S2 échoue ; une demande refusée ne prolonge pas l'attente.

Le refus ne déclenche aucun envoi à S2, ne modifie aucun résultat déjà enregistré
et n'effectue ni achat, ni facturation, ni nouvelle tentative automatique.
L'API répond `429`, avec le code stable `S2_TEMPORARILY_LIMITED`, un message
français et un `Retry-After` en secondes, sans compteur ni quota affiché.
Les traitements déjà lancés peuvent se terminer normalement.

Cette protection locale s'applique à une seule instance du serveur. L'état
temporaire est borné en mémoire et oublié au redémarrage. Ce n'est pas une
politique de facturation, une limite par compte, ni une protection distribuée.
E15-US08 reste à valider sur le service multi-utilisateur avant de le déclarer
complètement livré.
