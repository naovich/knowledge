# E4-US04 — Écouter un contenu en mode audio

## Intention utilisateur

En tant qu’utilisateur, je veux écouter un contenu afin d’apprendre sans lire.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E4-F4 — Mode audio |
| Priorité | P2 |
| Statut détaillé | Extension cadrée |
| Module externe | S5 |

## Définition produit

Le mode audio lit une version générée depuis un contenu pédagogique.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Contenu consulté | Oui | Cours, chapitre, section, notion, fiche, média ou arbre affiché. |
| Mode d’apprentissage | Oui | Lecture, fiche, focus, audio, vidéo, carte mentale, arbre ou note. |
| État utilisateur | Non | Avancement, lecture, note, contexte ou média disponible. |
| Action de suite | Non | Question, note, évaluation, révision, navigation ou retour au contenu source. |
| Résultat module externe | Oui | Sortie du module utilisée par Knowledge pour afficher une proposition, un contenu, une analyse ou une alerte. |

## Règles métier

- L’action “Écouter un contenu en mode audio” s’applique uniquement au contexte affiché ou choisi par l’utilisateur.
- Le mode d’apprentissage affiche un contenu existant et son contexte.
- L’utilisateur peut revenir au contenu source ou au niveau parent.
- Les notes et actions prises pendant l’apprentissage restent rattachées au contexte.
- Les médias affichent leur disponibilité ou leur statut de génération quand c’est pertinent.
- Module externe attendu : S5 fournit la génération média attendue : audio, visuel pédagogique ou vidéo simple.

## Parcours nominal

1. L’utilisateur ouvre un contenu pédagogique.
2. Il choisit le mode ou l’action “Écouter un contenu en mode audio”.
3. Le système affiche le contenu dans le format demandé.
4. L’utilisateur apprend, navigue, prend note ou lance une action contextuelle.
5. Il revient au contenu source ou poursuit vers l’action suivante.

## Cas limites

- Si le contenu demandé est vide, la vue affiche un état vide lié au contexte.
- Si un média est indisponible, son statut est affiché.
- Si l’utilisateur quitte la vue, le contexte de reprise reste identifiable.

## Critères d'acceptation

- L’utilisateur peut réaliser l’action “Écouter un contenu en mode audio”.
- Le contenu est consultable dans le mode attendu.
- Le contexte d’origine est identifiable.
- Les actions utiles sont accessibles.
- Le résultat utilise la contribution du module externe (S5).
