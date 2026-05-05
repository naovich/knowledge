# E1-US01 — Créer un domaine

## Intention utilisateur

En tant qu'utilisateur, je veux créer un domaine afin de regrouper mes cours autour d'un grand sujet d'apprentissage.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F1 — Créer un domaine |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Un domaine est le premier niveau de classement dans la bibliothèque. Il sert à séparer les grands espaces de connaissance.

Exemples de domaines valides :

- Informatique
- Mathématiques
- Anglais
- Histoire contemporaine
- Finance personnelle

Un domaine n'est pas un cours. Il ne porte pas directement un contenu pédagogique complet ; il contient des cours.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Nom du domaine | Oui | Doit être compréhensible seul par l'utilisateur. |
| Description | Non | Sert à préciser le périmètre du domaine. |
| Objectif général | Non | Sert à expliquer pourquoi l'utilisateur apprend ce domaine. |

## Règles métier

- Un domaine peut être créé sans cours.
- Un domaine appartient à la bibliothèque de l'utilisateur qui le crée.
- Deux domaines peuvent avoir le même nom si l'utilisateur les conserve volontairement.
- Si un domaine porte le même nom qu'un domaine existant, l'utilisateur doit pouvoir le voir avant de confirmer la création.
- Le nom d'un domaine ne doit pas être vide.
- Le nom d'un domaine ne doit pas être uniquement composé d'espaces.
- La création d'un domaine ne crée pas automatiquement un cours.
- La création d'un domaine ne déclenche pas de génération IA.

## Parcours nominal

1. L'utilisateur demande à créer un domaine.
2. Il renseigne au minimum le nom du domaine.
3. Il peut ajouter une description ou un objectif général.
4. Il confirme la création.
5. Le domaine apparaît dans sa bibliothèque.
6. Le domaine est disponible comme destination pour créer ou rattacher des cours.

## Cas limites

- Si le nom est vide, le domaine n'est pas créé.
- Si un domaine proche existe déjà, l'utilisateur peut quand même créer un nouveau domaine distinct.
- Si l'utilisateur abandonne la création avant confirmation, aucun domaine n'est ajouté.
- Si la bibliothèque ne contient encore aucun domaine, le nouveau domaine devient le premier domaine visible.

## Critères d'acceptation

- L'utilisateur peut créer un domaine avec un nom valide.
- Le domaine créé apparaît dans la bibliothèque.
- Le domaine peut exister sans cours.
- Le domaine peut recevoir des cours après sa création.
- Un doublon de nom ne fusionne jamais deux domaines automatiquement.
- L'utilisateur comprend quand un nom saisi est invalide.

