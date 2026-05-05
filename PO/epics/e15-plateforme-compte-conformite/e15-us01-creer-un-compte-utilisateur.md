# E15-US01 — Créer un compte utilisateur

## Intention utilisateur

En tant que nouvel utilisateur, je veux créer un compte.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F1 — Compte utilisateur |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

La création établit une identité utilisateur avec email ou SSO supporté.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Email ou SSO | Oui | Identité utilisée pour créer le compte. |
| Mot de passe | Oui si email | Mot de passe conforme à la politique de robustesse. |
| Acceptation légale | Oui | CGU et politique de confidentialité acceptées avant création. |
| État du compte | Oui | En attente de vérification ou actif selon le canal utilisé. |

## Règles métier

- Un compte est créé avec email vérifiable ou fournisseur SSO supporté.
- L’acceptation des conditions est obligatoire avant création.
- Un compte créé par email passe par une vérification d’adresse.
- Le workspace personnel est créé après activation du compte.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre l’inscription.
2. Il choisit email/mot de passe ou SSO.
3. Il accepte les conditions obligatoires.
4. Le système crée le compte et déclenche la vérification si nécessaire.
5. L’utilisateur accède à son workspace après activation.

## Cas limites

- Si l’email est invalide, le champ est signalé.
- Si le mot de passe est trop faible, les règles attendues sont affichées.
- Si l’email est déjà utilisé, le système propose de se connecter ou récupérer l’accès.

## Critères d'acceptation

- L’utilisateur peut créer un compte avec email et mot de passe.
- L’utilisateur peut créer un compte avec SSO supporté.
- Les conditions sont acceptées avant création.
- Le workspace personnel est disponible après activation.
