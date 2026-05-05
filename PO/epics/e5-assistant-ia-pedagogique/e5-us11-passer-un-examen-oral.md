# E5-US11 — Passer un examen oral

## Intention utilisateur

En tant qu’utilisateur, je veux passer un examen oral.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E5-F11 — Mode examen oral |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | S3 + S5 |

## Définition produit

L’examen oral pose des questions et corrige les réponses parlées.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contexte actif | Oui | Domaine, cours, notion, passage, question ou réponse concerné. |
| Demande utilisateur | Oui | Question, demande de reformulation, réponse à corriger ou consigne orale. |
| Réponse assistant | Oui | Explication, correction, question, analogie ou recommandation. |
| Suite possible | Non | Note, fiche, révision, évaluation ou poursuite de conversation. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Passer un examen oral” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- L’assistant utilise le contexte actif disponible.
- La réponse est formulée pour aider l’utilisateur à comprendre ou progresser.
- Une réponse utile peut être transformée en note ou fiche.
- Une correction distingue points corrects, erreurs, manques et amélioration attendue.
- Modules externes attendus : S3 fournit la génération, reformulation, correction ou structuration pédagogique attendue ; S5 fournit la génération média attendue : audio, visuel pédagogique ou vidéo simple.

## Parcours nominal

1. L’utilisateur ouvre l’assistant depuis un contexte.
2. Il demande “Passer un examen oral” ou formule une demande équivalente.
3. L’assistant analyse le contexte actif.
4. Il produit une réponse pédagogique structurée.
5. L’utilisateur poursuit, reformule, transforme en note ou lance une action de suite.

## Cas limites

- Si le contexte est insuffisant, l’assistant demande une précision.
- Si la demande contient plusieurs sujets, l’assistant peut les séparer.
- Si une réponse utilisateur est ambiguë, la correction indique ce qui est compris.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Passer un examen oral”.
- La réponse utilise le contexte actif.
- La réponse est compréhensible et exploitable.
- L’utilisateur peut poursuivre ou transformer le résultat.
- Le résultat utilise la contribution du module externe (S3 + S5).
