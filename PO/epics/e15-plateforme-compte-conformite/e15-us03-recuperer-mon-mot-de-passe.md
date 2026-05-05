# E15-US03 — Récupérer mon mot de passe

## Intention utilisateur

En tant qu’utilisateur, je veux réinitialiser mon mot de passe.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F3 — Récupération de mot de passe |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

La récupération permet de définir un nouveau mot de passe via lien sécurisé.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Email du compte | Oui | Adresse utilisée pour demander la réinitialisation. |
| Lien de réinitialisation | Oui | Lien temporaire envoyé par email si le compte existe. |
| Nouveau mot de passe | Oui | Mot de passe conforme aux règles de robustesse. |
| État des sessions | Oui | Sessions renouvelées ou invalidées après changement. |

## Règles métier

- La demande de réinitialisation peut être lancée depuis la connexion.
- Le message de demande reste identique que l’email existe ou non.
- Le lien de réinitialisation a une durée limitée.
- Après changement, les sessions existantes sont renouvelées ou invalidées selon la règle de sécurité retenue.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur demande une réinitialisation.
2. Il renseigne son email.
3. Le système envoie un lien si un compte correspond.
4. L’utilisateur choisit un nouveau mot de passe.
5. Le système confirme la mise à jour et propose la connexion.

## Cas limites

- Si le lien est expiré, l’utilisateur peut demander un nouveau lien.
- Si le nouveau mot de passe est faible, les règles attendues sont affichées.
- Si le lien a déjà été utilisé, une nouvelle demande est nécessaire.

## Critères d'acceptation

- L’utilisateur peut demander une réinitialisation.
- Un lien temporaire est envoyé quand le compte existe.
- L’utilisateur peut définir un nouveau mot de passe valide.
- L’accès au compte est récupérable après changement.
