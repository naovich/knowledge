# E2-US08 — Conserver le lien entre contenu généré et source originale

## Intention utilisateur

En tant qu’utilisateur, je veux connaître l’origine d’une information afin de pouvoir la vérifier.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F9 — Conserver le lien entre contenu généré et source originale |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S1 |

## Définition produit

La traçabilité conserve le lien entre résumé, notion, proposition ou contenu et la source précise qui le justifie.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source | Oui | Texte, fichier, URL, média, image ou document à traiter. |
| Type de source | Oui | Format réel ou déclaré de la source. |
| Résultat de préparation ou d’analyse | Oui | Résultat du module concerné : contenu préparé, résumé, notions candidates, proposition ou références selon l’action. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Conserver le lien entre contenu généré et source originale” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le résultat d’import garde la source originale consultable.
- Les passages utilisés dans un résultat conservent une référence source quand elle existe.
- L’utilisateur décide du rattachement, de l’intégration ou du rejet des propositions.
- Les avertissements de qualité sont affichés quand l’extraction ou l’analyse est partielle.
- Module externe attendu : S1 fournit la préparation documentaire attendue : texte, structure visible, blocs citables, références et limites techniques.

## Parcours nominal

1. L’utilisateur choisit ou ouvre une source.
2. Il lance l’action “Conserver le lien entre contenu généré et source originale”.
3. Le système analyse la source ou affiche le résultat existant.
4. L’utilisateur consulte le résultat, les références et les avertissements.
5. Il choisit l’action de suite : rattacher, intégrer, ignorer, relancer ou modifier.

## Cas limites

- Si la source est vide ou illisible, le système affiche une erreur exploitable.
- Si l’analyse est partielle, les parties disponibles restent consultables avec avertissement.
- Si plusieurs contenus proches existent, l’utilisateur choisit le rapprochement pertinent.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Conserver le lien entre contenu généré et source originale”.
- La source ou le résultat reste consultable.
- Les limites d’analyse sont visibles.
- Les références source sont conservées quand elles existent.
- Le résultat utilise la contribution du module externe (S1).
