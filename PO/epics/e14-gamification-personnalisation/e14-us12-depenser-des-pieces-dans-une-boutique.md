# E14-US12 — Dépenser des pièces dans une boutique

## Intention utilisateur

En tant qu’utilisateur, je veux acheter des décorations.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E14-F12 — Dépenser des pièces dans une boutique de décoration |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

La boutique propose des éléments cosmétiques achetables avec les pièces.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Action ou choix | Oui | Apprentissage, révision, évaluation, boss, thème, carte, boutique ou décoration. |
| Élément gamifié | Oui | XP, badge, quête, streak, thème, carte, pièce ou décoration. |
| Condition | Oui | Règle d’obtention, affichage, achat ou personnalisation. |
| Retour visible | Oui | Gain, état, récompense, élément disponible ou condition restante. |

## Règles métier

- L’action “Dépenser des pièces dans une boutique” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- La règle d’obtention ou d’utilisation est compréhensible.
- Les récompenses encouragent des actions utiles d’apprentissage.
- Les éléments cosmétiques personnalisent l’expérience.
- Le thème change l’habillage visuel ou narratif de la progression.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur réalise une action ou ouvre la zone de personnalisation.
2. Le système évalue “Dépenser des pièces dans une boutique”.
3. La règle, la récompense ou l’élément est affiché.
4. L’utilisateur consulte, choisit, achète ou applique l’élément.
5. Le résultat reste visible dans son espace.

## Cas limites

- Si la condition n’est pas remplie, le système explique la condition restante.
- Si le thème change, les récompenses existantes gardent une correspondance lisible.
- Si une quête expire, son état reste compréhensible.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Dépenser des pièces dans une boutique”.
- La règle d’obtention ou d’usage est visible.
- Le résultat gamifié est affiché.
- L’élément gagné ou choisi est retrouvable.
