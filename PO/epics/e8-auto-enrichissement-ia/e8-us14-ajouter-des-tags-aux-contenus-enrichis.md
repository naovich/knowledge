# E8-US14 — Ajouter des tags aux contenus enrichis

## Intention utilisateur

En tant qu’utilisateur, je veux retrouver les contenus enrichis.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E8-F14 — Ajouter des tags aux contenus enrichis |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S2 + S3 optionnel |

## Définition produit

Les tags d’enrichissement classent les ajouts sans modifier la hiérarchie.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Cible d’enrichissement | Oui | Domaine, cours, chapitre, section, notion ou demande utilisateur. |
| Information candidate | Oui | Trouvaille, ajout, tag, source ou proposition concernée. |
| Justification | Oui | Raison de pertinence, fraîcheur, comparaison ou origine. |
| Statut | Oui | Proposé, déjà étudié, à ajouter, à ignorer, à remplacer, à annoter ou nouveau à réviser. |
| Tag d’enrichissement | Oui | Tag contextualisé associé au contenu enrichi pour le retrouver sans ambiguïté. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Ajouter des tags aux contenus enrichis” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Chaque information candidate affiche son origine et sa justification.
- Les informations proches de l’existant sont comparées avant intégration.
- Le statut d’un ajout est visible à chaque étape.
- Les ajouts IA intégrés restent identifiables, masquables, modifiables ou supprimables.
- Un tag d’enrichissement possède un libellé, un contexte et une portée.
- Le regroupement par tag utilise l’identité du tag, pas seulement son libellé.
- Deux tags au même libellé restent distincts quand leur sens ou leur portée diffère.
- Avant d’ajouter un tag, l’IA cherche les tags existants proches ou homonymes.
- L’IA réutilise un tag existant quand le sens correspond clairement.
- L’IA crée un tag contextualisé quand aucun tag existant ne correspond clairement au même sens.
- Une fusion de tags incertaine reste une proposition à valider par l’utilisateur.
- En mode enrichissement automatique, une fusion très fiable peut être appliquée si elle est tracée, notifiée et réversible.
- Modules externes optionnels : S2 fournit des tags candidats agnostiques ; S3 contextualise ces tags avec les tags existants quand le contexte Knowledge est fourni.

## Parcours nominal

1. L’utilisateur choisit une cible ou formule une demande.
2. Il lance “Ajouter des tags aux contenus enrichis”.
3. Le système recherche, compare, classe ou prépare la proposition.
4. Le système compare les tags proposés avec les tags existants.
5. L’utilisateur consulte justification, source, statut et tag proposé.
6. Il valide, modifie, retire, masque, rejette, intègre ou planifie une suite.

## Cas limites

- Si la demande est trop vague, le système demande un cadrage.
- Si aucune source pertinente n’est trouvée, le résultat l’indique.
- Si la trouvaille est déjà étudiée, elle est classée comme telle.
- Si un tag homonyme existe avec un sens différent, un tag contextualisé distinct est proposé.
- Si plusieurs tags proches existent, le système affiche l’ambiguïté avant fusion.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Ajouter des tags aux contenus enrichis”.
- La proposition affiche origine et justification.
- Le statut de l’ajout est visible.
- L’utilisateur dispose d’une décision claire.
- Le tag ajouté ou proposé est contextualisé.
- Les tags homonymes sont distingués par leur identité et leur portée.
- L’utilisateur peut retirer un tag ajouté par l’IA sans supprimer le contenu enrichi.
- Les suggestions des modules externes optionnels S2 et S3 sont affichées comme aide quand elles existent.
