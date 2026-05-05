# E3-US03 — Générer et intégrer une structure complète de cours

## Intention utilisateur

En tant qu’utilisateur, je veux intégrer un cours généré afin de l’utiliser dans ma bibliothèque.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E3-F3 — Générer et intégrer une structure de cours avec modules, chapitres, sections, notions, tags et liens simples |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S3 |

## Définition produit

L’intégration transforme une proposition IA en cours, modules, chapitres, sections, notions, tags et liens simples.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Sujet ou corpus | Oui | Sujet saisi, source unique ou plusieurs sources utilisées pour générer le cours. |
| Niveau cible | Oui | Niveau de profondeur attendu : débutant, intermédiaire, avancé ou expert. |
| Structure ou contenu généré | Oui | Plan, cours, notion, fiche, exemple, média ou cas pratique produit. |
| Origine du contenu | Oui | Sources utilisées ou indication de connaissance générée par l’IA. |
| Tags générés | Non | Tags contextualisés proposés ou ajoutés avec leur sens et leur portée. |
| Liens simples générés | Non | Connexions non typées entre notions existantes ou créées dans le cours généré. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Générer et intégrer une structure complète de cours” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le résultat généré respecte le niveau cible choisi.
- Les contenus issus de sources conservent leur traçabilité.
- Les contenus issus de connaissance IA sont identifiés comme tels.
- En mode automatique, les ajouts IA sont notifiés et restent masquables, modifiables ou supprimables.
- Les tags générés par l’IA ont un libellé, un contexte et une portée compréhensibles.
- Avant d’ajouter un tag, l’IA cherche les tags existants proches ou homonymes.
- L’IA réutilise un tag existant quand le sens correspond clairement.
- L’IA crée un tag contextualisé quand aucun tag existant ne correspond clairement au même sens.
- En mode validation manuelle, une fusion de tags existants reste une proposition à valider.
- En mode automatique, une fusion de tags existants peut être appliquée seulement si l’équivalence de sens est très fiable, tracée, notifiée et réversible.
- Les liens simples générés restent des connexions non typées entre notions.
- Module externe attendu : S3 fournit la génération, reformulation, correction ou structuration pédagogique attendue.

## Parcours nominal

1. L’utilisateur choisit un sujet, un contenu ou un corpus.
2. Il précise le niveau cible et les options utiles.
3. Il lance l’action “Générer et intégrer une structure complète de cours”.
4. L’IA produit une proposition ou un contenu.
5. Le système compare les tags proposés avec les tags existants.
6. L’utilisateur valide, modifie, intègre, masque, supprime ou relance selon le mode choisi.

## Cas limites

- Si le sujet est trop vague, l’IA demande une précision.
- Si une source est inexploitable, elle est signalée dans la proposition.
- Si une partie repose sur connaissance IA sans source, son origine est indiquée.
- Si plusieurs tags proches existent, le système affiche l’ambiguïté ou applique la règle du mode choisi.
- Si un lien simple vise une notion absente, le lien est présenté comme incohérent avant intégration.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Générer et intégrer une structure complète de cours”.
- Le résultat respecte le niveau cible.
- L’origine source ou IA est visible.
- L’utilisateur peut agir sur le contenu généré.
- Les tags générés respectent les règles d’homonymie, réutilisation, création contextualisée et fusion.
- Les liens simples générés sont consultables après intégration.
- Le résultat utilise la contribution du module externe (S3).
