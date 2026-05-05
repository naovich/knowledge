# E6-US05 — Corriger les réponses ouvertes avec IA

## Intention utilisateur

En tant qu’utilisateur, je veux recevoir une correction pédagogique.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E6-F5 — Corriger les réponses ouvertes avec IA |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S3 |

## Définition produit

La correction compare la réponse libre aux attentes et explique les écarts.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu évalué | Oui | Cours, chapitre, section ou notion ciblé. |
| Support d’évaluation | Oui | Question, exercice, cas pratique, oral, image ou boss. |
| Réponse utilisateur | Non | Choix, texte libre, réponse courte, oral ou production visuelle. |
| Feedback | Oui | Résultat, correction, points corrects, erreurs, manques et piste d’amélioration. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Corriger les réponses ouvertes avec IA” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Chaque support d’évaluation cible une ou plusieurs notions.
- La difficulté correspond au niveau cible ou au contexte choisi.
- Le feedback explique le résultat et donne une piste d’amélioration.
- Le résultat peut alimenter les vues de maîtrise et de progression.
- Module externe attendu : S3 fournit la génération, reformulation, correction ou structuration pédagogique attendue.

## Parcours nominal

1. L’utilisateur choisit le contenu à évaluer.
2. Il lance “Corriger les réponses ouvertes avec IA”.
3. Le système présente le support d’évaluation.
4. L’utilisateur répond.
5. Le système affiche résultat, correction et suite recommandée.

## Cas limites

- Si le contenu cible manque de matière, l’évaluation indique sa limite.
- Si la réponse est vide, elle est traitée comme non répondue.
- Si la correction est incertaine, le feedback affiche cette incertitude.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Corriger les réponses ouvertes avec IA”.
- Le support cible le contenu choisi.
- La correction ou le résultat est affiché.
- Le feedback aide à progresser.
- Le résultat utilise la contribution du module externe (S3).
