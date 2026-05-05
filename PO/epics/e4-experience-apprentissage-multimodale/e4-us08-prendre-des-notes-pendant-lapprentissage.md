# E4-US08 — Prendre des notes pendant l’apprentissage

## Intention utilisateur

En tant qu’utilisateur, je veux prendre des notes afin de conserver mes réflexions personnelles.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E4-F8 — Prendre des notes pendant l’apprentissage |
| Priorité | P1 |
| Statut détaillé | Cadré pour tickets |
| Module externe | Aucun |

## Définition produit

Une note est un contenu personnel libre, lié au contenu consulté et modifiable avec auto-enregistrement.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu consulté | Oui | Cours, chapitre, section, notion, fiche, média ou arbre affiché. |
| Mode d’apprentissage | Oui | Lecture, fiche, focus, audio, vidéo, carte mentale, arbre ou note. |
| État utilisateur | Non | Avancement, lecture, note, contexte ou média disponible. |
| Action de suite | Non | Question, note, évaluation, révision, navigation ou retour au contenu source. |

## Règles métier

- L’action “Prendre des notes pendant l’apprentissage” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le mode d’apprentissage affiche un contenu existant et son contexte.
- L’utilisateur peut revenir au contenu source ou au niveau parent.
- Les notes et actions prises pendant l’apprentissage restent rattachées au contexte.
- Les médias affichent leur disponibilité ou leur statut de génération quand c’est pertinent.
- Cette US est portée par l’application Knowledge sans module externe obligatoire.

## Parcours nominal

1. L’utilisateur ouvre un contenu pédagogique.
2. Il choisit le mode ou l’action “Prendre des notes pendant l’apprentissage”.
3. Le système affiche le contenu dans le format demandé.
4. L’utilisateur apprend, navigue, prend note ou lance une action contextuelle.
5. Il revient au contenu source ou poursuit vers l’action suivante.

## Cas limites

- Si le contenu demandé est vide, la vue affiche un état vide lié au contexte.
- Si un média est indisponible, son statut est affiché.
- Si l’utilisateur quitte la vue, le contexte de reprise reste identifiable.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Prendre des notes pendant l’apprentissage”.
- Le contenu est consultable dans le mode attendu.
- Le contexte d’origine est identifiable.
- Les actions utiles sont accessibles.
