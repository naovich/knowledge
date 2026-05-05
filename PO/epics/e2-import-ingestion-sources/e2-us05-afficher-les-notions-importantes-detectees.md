# E2-US05 — Afficher les notions importantes détectées

## Intention utilisateur

En tant qu’utilisateur, je veux voir les notions importantes détectées après l’analyse d’une source afin de comprendre ce que cette source peut m’apprendre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F5 — Afficher les notions importantes détectées |
| Priorité | P0 |
| Statut détaillé | Prêt pour tickets |
| Module externe | S2 + S3 |

## Définition produit

Une notion détectée est issue de deux étapes : S2 extrait les notions candidates depuis la source préparée, puis S3 retient et qualifie les notions importantes avec le contexte Knowledge.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source importée | Oui | Source déjà ajoutée ou préparée dans Knowledge. |
| Contenu disponible | Oui | Texte, structure ou blocs exploitables issus de la source. |
| Notion candidate | Oui | Notion extraite par S2 depuis le contenu préparé. |
| Notion importante retenue | Oui | Notion retenue par S3 pour l’apprentissage. |
| Statut par rapport à l’existant | Oui | Statut retourné par S3 à partir du contexte Knowledge fourni. |
| Connaissance existante proche | Non | Notion ou contenu existant le plus proche quand S3 l’indique dans son résultat. |
| Traçabilité | Oui | Lien vers la source originale ou le passage précis quand il existe. |
| Résultat module externe | Oui | S2 fournit les notions candidates ; S3 fournit les notions retenues et leur statut contextualisé. |

## Règles métier

- Les notions candidates sont produites par S2 après préparation de la source.
- Les notions importantes affichées sont produites par S3 à partir du résultat S2 et du contexte Knowledge.
- L’utilisateur consulte les notions détectées depuis la source analysée.
- Une notion importante est une notion utile pour comprendre, apprendre ou réviser le contenu de la source.
- Chaque notion détectée conserve les passages sources qui la justifient quand ils existent.
- Chaque notion retenue affiche le statut par rapport aux connaissances existantes retourné par S3.
- Une notion proche ou déjà présente affiche la connaissance existante concernée quand elle est identifiée.
- Modules externes attendus : S2 retourne les notions candidates ; S3 retourne les notions importantes retenues, leur statut par rapport à l’existant et les connaissances proches quand elles sont identifiées.

## Parcours nominal

1. Une source importée dispose d’un contenu exploitable.
2. S2 produit les notions candidates à partir du contenu exploitable.
3. S3 produit les notions importantes retenues à partir du résultat S2 et du contexte Knowledge.
4. S3 retourne les notions avec leur statut par rapport aux connaissances existantes.
5. Knowledge affiche le résultat produit par S3.
6. L’utilisateur consulte les notions et leurs passages sources associés.
7. L’utilisateur peut demander une nouvelle analyse si le contenu source ou le résultat affiché a changé.

## Cas limites

- Quand S3 retourne un état d’erreur ou d’impossibilité d’analyse, Knowledge affiche cet état à l’utilisateur.
- Quand S2 ou S3 retourne une liste vide, Knowledge affiche un état vide cohérent avec le résultat retourné.
- Quand S3 retourne plusieurs connaissances proches, Knowledge affiche les alternatives fournies.
- Quand S3 retourne une notion sans statut de proximité, Knowledge affiche la notion avec le statut fourni ou l’absence de statut indiquée par S3.

## Critères d'acceptation

- Après analyse exploitable d’une source, les notions importantes détectées sont consultables.
- Chaque notion détectée possède un titre et une description courte.
- Chaque notion détectée affiche son statut par rapport aux connaissances existantes.
- Les notions proches ou déjà présentes indiquent la connaissance existante concernée quand elle est identifiée.
- Les références source sont conservées quand elles existent.
- Le résultat affiché par Knowledge correspond au résultat contextualisé produit par S3.
