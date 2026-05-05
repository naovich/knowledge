# E15-US02 — Se connecter

## Intention utilisateur

En tant qu’utilisateur, je veux accéder à mon espace.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F2 — Authentification (login, mot de passe, SSO) |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

La connexion ouvre une session après authentification réussie.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Identifiant | Oui | Email ou fournisseur SSO utilisé. |
| Secret ou preuve SSO | Oui | Mot de passe ou validation du fournisseur. |
| Session | Oui | Session ouverte après authentification réussie. |
| Destination après connexion | Oui | Tableau de bord ou dernière vue pertinente. |

## Règles métier

- Une connexion réussie ouvre une session utilisateur.
- Un message d’échec reste clair sans exposer d’information sensible.
- L’utilisateur peut se déconnecter depuis son espace.
- Plusieurs échecs peuvent déclencher une protection temporaire.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre la connexion.
2. Il saisit ses identifiants ou choisit un SSO.
3. Le système vérifie l’accès.
4. Une session est ouverte.
5. L’utilisateur arrive dans son espace.

## Cas limites

- Si les identifiants sont invalides, un message unique est affiché.
- Si le compte attend une vérification, le système propose de renvoyer la vérification.
- Si la protection temporaire est active, le délai ou l’action de reprise est indiqué.

## Critères d'acceptation

- L’utilisateur peut se connecter avec email et mot de passe.
- L’utilisateur peut se connecter via SSO supporté.
- Une session est ouverte après succès.
- L’utilisateur peut se déconnecter.
