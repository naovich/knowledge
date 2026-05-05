# E5-US06 — Corriger une réponse intelligente

## Intention utilisateur

En tant qu’utilisateur, je veux être corrigé sur le sens de ma réponse.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E5-F6 — Correction intelligente d’une réponse |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S3 |

## Définition produit

La correction analyse exactitude, complétude, erreurs, manques et meilleure réponse.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contexte actif | Oui | Domaine, cours, notion, passage, question ou réponse concerné. |
| Demande utilisateur | Oui | Question, demande de reformulation, réponse à corriger ou consigne orale. |
| Réponse assistant | Oui | Explication, correction, question, analogie ou recommandation. |
| Suite possible | Non | Note, fiche, révision, évaluation ou poursuite de conversation. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Corriger une réponse intelligente” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- L’assistant utilise le contexte actif disponible.
- La réponse est formulée pour aider l’utilisateur à comprendre ou progresser.
- Une réponse utile peut être transformée en note ou fiche.
- Une correction distingue points corrects, erreurs, manques et amélioration attendue.
- Module externe attendu : S3 fournit la génération, reformulation, correction ou structuration pédagogique attendue.

## Parcours nominal

1. L’utilisateur ouvre l’assistant depuis un contexte.
2. Il demande “Corriger une réponse intelligente” ou formule une demande équivalente.
3. L’assistant analyse le contexte actif.
4. Il produit une réponse pédagogique structurée.
5. L’utilisateur poursuit, reformule, transforme en note ou lance une action de suite.

## Cas limites

- Si le contexte est insuffisant, l’assistant demande une précision.
- Si la demande contient plusieurs sujets, l’assistant peut les séparer.
- Si une réponse utilisateur est ambiguë, la correction indique ce qui est compris.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Corriger une réponse intelligente”.
- La réponse utilise le contexte actif.
- La réponse est compréhensible et exploitable.
- L’utilisateur peut poursuivre ou transformer le résultat.
- Le résultat utilise la contribution du module externe (S3).
