# E1-US03 — Créer un cours dans un domaine

## Intention utilisateur

En tant qu'utilisateur, je veux créer un cours dans un domaine afin de structurer un sujet précis à apprendre.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F2 — Créer un cours dans un domaine |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Un cours est un contenu structuré rattaché à un seul domaine. Il représente un sujet que l'utilisateur souhaite apprendre progressivement.

Exemples :

- Domaine : Informatique ; cours : Bases de données relationnelles
- Domaine : Mathématiques ; cours : Probabilités
- Domaine : Langues ; cours : Grammaire anglaise B1

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Domaine de rattachement | Oui | Le cours doit appartenir à un domaine existant. |
| Nom du cours | Oui | Doit désigner clairement le sujet du cours. |
| Description | Non | Sert à préciser le contenu du cours. |
| Objectif d'apprentissage | Non | Décrit ce que l'utilisateur veut savoir faire ou comprendre. |
| Niveau cible | Oui | Débutant, intermédiaire, avancé ou expert. |

## Règles métier

- Un cours ne peut pas exister sans domaine.
- Un cours peut être créé vide, sans module.
- Un cours peut être complété progressivement.
- Le niveau cible décrit la profondeur attendue du cours : débutant, intermédiaire, avancé ou expert.
- Le niveau cible ne mesure pas ce que l'utilisateur maîtrise déjà.
- Le niveau cible peut être modifié plus tard si l'objectif d'apprentissage évolue.
- Deux cours peuvent avoir le même nom s'ils sont dans des domaines différents.
- Dans un même domaine, deux cours ne peuvent pas avoir le même nom.

## Parcours nominal

1. L'utilisateur choisit un domaine.
2. Il demande à créer un cours.
3. Il renseigne le nom du cours.
4. Il choisit un niveau cible.
5. Il peut renseigner une description et un objectif d'apprentissage.
6. Il confirme.
7. Le cours apparaît dans le domaine choisi.
8. Le cours peut ensuite recevoir des modules.

## Cas limites

- Si aucun domaine n'existe, l'utilisateur doit d'abord créer un domaine.
- Si le nom du cours est vide, le cours n'est pas créé.
- Si un cours du même domaine porte déjà ce nom, le cours n'est pas créé.
- Si le niveau cible n'est pas défini, l'utilisateur doit en choisir un avant validation.
- Si l'utilisateur abandonne avant confirmation, aucun cours n'est ajouté.

## Critères d'acceptation

- L'utilisateur peut créer un cours dans un domaine existant.
- Un cours créé apparaît dans son domaine.
- Un cours peut rester vide après création.
- Le niveau cible du cours est visible ou consultable.
- Le niveau cible est distinct des connaissances déjà acquises par l'utilisateur.
- Le produit empêche la création de deux cours portant le même nom dans un même domaine.
