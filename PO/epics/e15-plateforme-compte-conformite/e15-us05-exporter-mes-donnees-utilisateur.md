# E15-US05 — Exporter mes données utilisateur

## Intention utilisateur

En tant qu’utilisateur, je veux exporter mes données.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F5 — Export des données utilisateur (RGPD) |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

L’export produit un fichier portable des données personnelles et pédagogiques.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Périmètre d’export | Oui | Profil, contenus pédagogiques, notes, sources, scores, historique et paramètres exportables. |
| Format d’export | Oui | Format portable et lisible par machine. |
| Statut de préparation | Oui | Demandé, en préparation, prêt ou expiré. |
| Lien de récupération | Oui quand prêt | Lien temporaire permettant de télécharger l’export. |

## Règles métier

- L’export couvre les données personnelles et pédagogiques de l’utilisateur.
- Les secrets comme mot de passe ou jetons d’accès sont exclus de l’export.
- Un export volumineux peut être préparé en différé.
- Le lien de récupération est temporaire.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre la gestion des données.
2. Il demande un export.
3. Le système affiche le périmètre exporté.
4. L’export est préparé.
5. L’utilisateur télécharge l’archive quand elle est prête.

## Cas limites

- Si aucun contenu pédagogique n’existe, l’export contient au minimum le profil et les paramètres disponibles.
- Si l’export expire, l’utilisateur peut en demander un nouveau.
- Si la préparation échoue, un statut exploitable est affiché.

## Critères d'acceptation

- L’utilisateur peut demander un export.
- Le périmètre exporté est clair.
- L’export est récupérable quand il est prêt.
- Les secrets de connexion sont absents de l’export.
