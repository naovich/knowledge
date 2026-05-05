# E3-US12 — Générer un mode vidéo simple

## Intention utilisateur

En tant qu’utilisateur, je veux regarder une vidéo simple afin d’apprendre avec voix et visuels.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E3-F12 — Générer un mode vidéo simple |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | S5 |

## Définition produit

La vidéo simple combine voix off, textes courts et visuels explicatifs sans montage complexe.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Sujet ou corpus | Oui | Sujet saisi, source unique ou plusieurs sources utilisées pour générer le cours. |
| Niveau cible | Oui | Niveau de profondeur attendu : débutant, intermédiaire, avancé ou expert. |
| Structure ou contenu généré | Oui | Plan, cours, notion, fiche, exemple, média ou cas pratique produit. |
| Origine du contenu | Oui | Sources utilisées ou indication de connaissance générée par l’IA. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Générer un mode vidéo simple” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le résultat généré respecte le niveau cible choisi.
- Les contenus issus de sources conservent leur traçabilité.
- Les contenus issus de connaissance IA sont identifiés comme tels.
- En mode automatique, les ajouts IA sont notifiés et restent masquables, modifiables ou supprimables.
- Module externe attendu : S5 fournit la génération média attendue : audio, visuel pédagogique ou vidéo simple.

## Parcours nominal

1. L’utilisateur choisit un sujet, un contenu ou un corpus.
2. Il précise le niveau cible et les options utiles.
3. Il lance l’action “Générer un mode vidéo simple”.
4. L’IA produit une proposition ou un contenu.
5. L’utilisateur valide, modifie, intègre, masque, supprime ou relance selon le mode choisi.

## Cas limites

- Si le sujet est trop vague, l’IA demande une précision.
- Si une source est inexploitable, elle est signalée dans la proposition.
- Si une partie repose sur connaissance IA sans source, son origine est indiquée.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Générer un mode vidéo simple”.
- Le résultat respecte le niveau cible.
- L’origine source ou IA est visible.
- L’utilisateur peut agir sur le contenu généré.
- Le résultat utilise la contribution du module externe (S5).
