# E15-US08 — Appliquer une limite interne anti-abus

## Intention utilisateur

En tant que produit, je veux protéger le service.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E15-F8 — Limite interne anti-abus (fair use, non exposée à l’utilisateur) |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Le fair use détecte les usages anormaux et applique un mode dégradé compréhensible.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Signal d’usage intensif | Oui | Volume ou fréquence anormale détectée côté plateforme. |
| Règle de fair use | Oui | Limite interne de protection du service. |
| Réponse produit | Oui | Mode dégradé, attente ou message adapté. |
| Information utilisateur | Oui si impact | Message compréhensible si l’expérience est ralentie ou temporairement limitée. |

## Règles métier

- Le fair use protège la plateforme contre les usages anormalement intensifs.
- La limite interne n’est pas présentée comme un compteur quotidien d’usage.
- L’utilisateur reçoit un message clair quand le fair use impacte son expérience.
- Le mode dégradé temporaire est privilégié à une facturation surprise.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. La plateforme détecte un usage anormalement intensif.
2. Le système applique la règle de fair use.
3. L’expérience passe en mode normal, ralenti ou temporairement limité selon le cas.
4. L’utilisateur voit un message si son action est impactée.
5. Le service revient au comportement normal quand la situation le permet.

## Cas limites

- Si le signal est ponctuel, le système peut seulement ralentir ou différer.
- Si l’usage intensif continue, le message utilisateur devient plus explicite.
- Si l’utilisateur conteste la limitation, une action de support ou contact peut être proposée.

## Critères d'acceptation

- La plateforme peut appliquer une limite anti-abus.
- Le fair use reste interne et simple côté utilisateur.
- L’utilisateur est informé quand son expérience est impactée.
- Aucune facturation surprise n’est déclenchée par cette règle.
