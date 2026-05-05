# E2-US13 — Proposer le rattachement des notions détectées aux cours existants

## Intention utilisateur

En tant qu’utilisateur, je veux que les notions détectées dans une source soient proposées au bon endroit dans mes cours afin de décider rapidement quoi ajouter, rapprocher ou ignorer.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E2-F14 — Proposer le rattachement des notions détectées aux cours existants |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | S3 |

## Définition produit

Le rattachement proposé est une suggestion d’emplacement produite par S3 à partir des notions candidates S2 et du contexte Knowledge. La suggestion indique où une notion peut être ajoutée, rapprochée ou renforcée.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Source importée | Oui | Source déjà analysée ou en cours d’analyse. |
| Notion candidate | Oui | Notion issue de l’analyse S2, avec titre, description courte et passages sources associés quand ils existent. |
| Cours candidat | Non | Cours existant dans lequel la notion pourrait être ajoutée ou rapprochée. |
| Emplacement candidat | Non | Module, chapitre, section ou notion existante proposé comme point de rattachement. |
| Type de proposition | Oui | Nouvelle notion, notion proche d’une notion existante, notion déjà présente ou proposition incertaine. |
| Justification | Oui | Explication courte indiquant pourquoi cet emplacement est proposé. |
| Score de confiance | Non | Indication lisible de fiabilité : forte, moyenne ou faible. |
| Décision utilisateur | Oui | Accepter, modifier l’emplacement, ignorer ou garder en attente. |
| Traçabilité | Oui | Lien entre la notion proposée et les passages de la source qui la justifient quand ils existent. |
| Résultat module externe | Oui | S3 fournit les propositions de rattachement contextualisées avec l’existant Knowledge. |

## Règles métier

- Une proposition concerne une notion détectée dans une source importée.
- Une même notion détectée peut recevoir plusieurs emplacements candidats si plusieurs cours semblent pertinents.
- Le système distingue une notion nouvelle, une notion proche d’une notion existante et une notion déjà présente.
- Une proposition incertaine doit être affichée comme incertaine.
- L’utilisateur choisit la décision finale pour chaque proposition.
- Accepter une proposition rattache la notion à l’emplacement choisi par l’utilisateur.
- Modifier une proposition permet de choisir un autre cours, module, chapitre, section ou notion existante.
- Ignorer une proposition la retire de la liste d’actions à traiter pour cette source.
- Garder une proposition en attente permet de la revoir plus tard.
- Les notions acceptées conservent le lien avec la source d’origine.
- Module externe attendu : S3 retourne les propositions de rattachement à partir des notions candidates et du contexte Knowledge fourni.

## Parcours nominal

1. L’utilisateur consulte les notions détectées dans une source importée.
2. Il lance l’action “Proposer le rattachement aux cours existants” ou consulte les propositions déjà calculées.
3. S3 produit les propositions de rattachement à partir des notions candidates et du contexte Knowledge.
4. Knowledge affiche les propositions par notion détectée.
5. L’utilisateur consulte pour chaque proposition l’emplacement suggéré, le type de proposition, la justification et la source.
6. L’utilisateur accepte, modifie, ignore ou garde en attente chaque proposition.
7. Le système applique les décisions acceptées et conserve les décisions prises.

## Cas limites

- Si aucun cours existant ne semble pertinent, la notion est affichée comme nouvelle sans emplacement recommandé.
- Si plusieurs emplacements sont plausibles, le système les affiche comme alternatives.
- Si une notion détectée correspond fortement à une notion existante, le système propose un rapprochement plutôt qu’une création de doublon.
- Si la source ne contient aucune notion détectée, aucune proposition de rattachement n’est affichée.
- Si la comparaison est incertaine, la proposition reste visible avec une confiance faible.

## Critères d'acceptation

- L’utilisateur peut obtenir des propositions de rattachement pour les notions détectées dans une source.
- Chaque proposition indique la notion concernée, l’emplacement proposé et le type de proposition.
- L’utilisateur peut accepter, modifier, ignorer ou garder en attente chaque proposition.
- Une proposition acceptée conserve la traçabilité vers la source d’origine.
- Les notions proches ou déjà présentes sont distinguées des notions nouvelles.
- Les propositions incertaines sont identifiables.
- Le résultat affiché par Knowledge correspond au résultat produit par S3.
