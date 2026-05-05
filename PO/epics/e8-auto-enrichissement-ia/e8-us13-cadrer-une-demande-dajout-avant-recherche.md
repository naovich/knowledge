# E8-US13 — Cadrer une demande d’ajout avant recherche

## Intention utilisateur

En tant qu’utilisateur, je veux préciser ma demande avant recherche.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E8-F13 — Cadrer une demande d’ajout avant recherche |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S4 |

## Définition produit

Le cadrage précise sujet, périmètre, niveau, objectif et type d’information.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Cible d’enrichissement | Oui | Domaine, cours, chapitre, section, notion ou demande utilisateur. |
| Information candidate | Oui | Trouvaille, ajout, tag, source ou proposition concernée. |
| Justification | Oui | Raison de pertinence, fraîcheur, comparaison ou origine. |
| Statut | Oui | Proposé, déjà étudié, à ajouter, à ignorer, à remplacer, à annoter ou nouveau à réviser. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Cadrer une demande d’ajout avant recherche” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Chaque information candidate affiche son origine et sa justification.
- Les informations proches de l’existant sont comparées avant intégration.
- Le statut d’un ajout est visible à chaque étape.
- Les ajouts IA intégrés restent identifiables, masquables, modifiables ou supprimables.
- Module externe attendu : S4 fournit la recherche externe, la qualification, la critique ou la proposition d’enrichissement attendue.

## Parcours nominal

1. L’utilisateur choisit une cible ou formule une demande.
2. Il lance “Cadrer une demande d’ajout avant recherche”.
3. Le système recherche, compare, classe ou prépare la proposition.
4. L’utilisateur consulte justification, source et statut.
5. Il valide, modifie, masque, rejette, intègre ou planifie une suite.

## Cas limites

- Si la demande est trop vague, le système demande un cadrage.
- Si aucune source pertinente n’est trouvée, le résultat l’indique.
- Si la trouvaille est déjà étudiée, elle est classée comme telle.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Cadrer une demande d’ajout avant recherche”.
- La proposition affiche origine et justification.
- Le statut de l’ajout est visible.
- L’utilisateur dispose d’une décision claire.
- Le résultat utilise la contribution du module externe (S4).
