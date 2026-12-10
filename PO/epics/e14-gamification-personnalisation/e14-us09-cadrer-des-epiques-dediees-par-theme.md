# E14-US09 — Cadrer des épiques dédiées par thème

## Intention utilisateur

En tant que PO, je veux cadrer chaque thème majeur.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E14-F9 — Cadrer des épiques dédiées par thème |
| Priorité | P3 |
| Statut détaillé | Extension cadrée |
| Module externe | Aucun |

## Définition produit

Une épique thème décrit univers, récompenses, carte, décorations et règles narratives.

## Livrable

Les épiques thème sont cadrées dans [themes/](./themes/README.md) : un gabarit commun, les règles narratives communes,
et une fiche par thème ([Classique](./themes/classique.md), [Aventure](./themes/aventure.md), [Espace](./themes/espace.md),
[Jardin](./themes/jardin.md)). Un test web vérifie que les mots des fiches et ceux du code sont identiques.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Action ou choix | Oui | Apprentissage, révision, évaluation, boss, thème, carte, boutique ou décoration. |
| Élément gamifié | Oui | XP, badge, quête, streak, thème, carte, pièce ou décoration. |
| Condition | Oui | Règle d’obtention, affichage, achat ou personnalisation. |
| Retour visible | Oui | Gain, état, récompense, élément disponible ou condition restante. |

## Règles métier

- L’action “Cadrer des épiques dédiées par thème” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- La règle d’obtention ou d’utilisation est compréhensible.
- Les récompenses encouragent des actions utiles d’apprentissage.
- Les éléments cosmétiques personnalisent l’expérience.
- Le thème change l’habillage visuel ou narratif de la progression.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur réalise une action ou ouvre la zone de personnalisation.
2. Le système évalue “Cadrer des épiques dédiées par thème”.
3. La règle, la récompense ou l’élément est affiché.
4. L’utilisateur consulte, choisit, achète ou applique l’élément.
5. Le résultat reste visible dans son espace.

## Cas limites

- Si la condition n’est pas remplie, le système explique la condition restante.
- Si le thème change, les récompenses existantes gardent une correspondance lisible.
- Si une quête expire, son état reste compréhensible.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Cadrer des épiques dédiées par thème”.
- La règle d’obtention ou d’usage est visible.
- Le résultat gamifié est affiché.
- L’élément gagné ou choisi est retrouvable.
