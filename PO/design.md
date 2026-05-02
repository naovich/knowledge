# Knowledge — Guide de design des illustrations PO

## 1. Objectif

Ce document définit les règles visuelles à suivre pour créer les images d’illustration des user stories du backlog produit.

Les visuels ne doivent pas représenter l’interface finale de l’application. Ils servent à expliquer rapidement une intention produit, comme dans un support PowerPoint, une documentation PO ou un schéma de compréhension.

Chaque illustration doit permettre de comprendre la user story en quelques secondes, même sans lire tout le texte du ticket.

## 2. Type de visuel attendu

Les images doivent être des schémas d’illustration produit, pas des maquettes UI détaillées.

Style recherché :

- infographie claire ;
- schéma de compréhension ;
- visuel utilisable dans une présentation ;
- lecture rapide ;
- peu de texte ;
- étapes explicites ;
- icônes simples ;
- structure propre et aérée.

À éviter :

- fausse interface trop détaillée ;
- dashboard complet ;
- captures d’écran fictives trop réalistes ;
- surcharge de composants ;
- trop de microtextes ;
- styles différents d’une user story à l’autre.

## 3. Format général

Format recommandé :

- ratio 16:9 ;
- fond blanc ou très clair ;
- composition horizontale ;
- lisible dans un fichier Markdown, une présentation ou une documentation ;
- export en PNG.

Convention de nommage :

```txt
<epic>-<user-story>-<titre-court>.png
```

Exemples :

```txt
e1-us1-creer-gerer-domaine-connaissance.png
e1-us3-arbre-progression-connaissances.png
e1-us4-cartographie-relationnelle-connaissances.png
```

## 4. Structure d’une illustration

Chaque image doit suivre une structure stable.

```txt
Titre de la user story
Sous-titre explicatif court

Étape 1 → Étape 2 → Étape 3

Bénéfices / ce que cela permet
```

| Zone | Rôle |
|---|---|
| Titre | Identifie la user story. |
| Sous-titre | Explique l’objectif en une phrase. |
| Zone centrale | Montre le processus ou le concept principal. |
| Flèches | Montrent la progression logique. |
| Bloc bénéfices | Résume la valeur utilisateur. |

## 5. Style visuel

Direction artistique :

- moderne ;
- épuré ;
- pédagogique ;
- professionnel ;
- légèrement gamifié ;
- compatible SaaS ;
- cohérent avec un produit d’apprentissage assisté par IA.

Couleurs recommandées :

| Usage | Couleur indicative |
|---|---|
| Couleur principale | Bleu / violet |
| Validation / progression | Vert |
| Attention / partiel | Orange |
| Fragile / faible maîtrise | Rouge doux |
| Fond | Blanc ou gris très clair |
| Texte principal | Bleu nuit / gris foncé |

## 6. Icônes

Les icônes doivent être simples, cohérentes et compréhensibles.

| Concept | Icône possible |
|---|---|
| Utilisateur | Silhouette simple |
| Domaine | Dossier, globe, livre, ordinateur |
| Informatique | Écran ou code |
| Mathématiques | Fonction, formule, calculatrice |
| Langues | Bulle de discussion |
| Sciences | Livre, atome, microscope |
| Progression | Barres, jauge, cible |
| Personnalisation | Palette ou crayon |
| Gestion | Engrenage, crayon, menu |
| Suppression | Poubelle rouge |

## 7. Niveau de détail

Les illustrations doivent rester conceptuelles.

Bon niveau de détail :

- montrer les grandes étapes ;
- montrer les objets métier importants ;
- montrer les bénéfices utilisateur ;
- utiliser des exemples représentatifs.

Mauvais niveau de détail :

- représenter tous les boutons ;
- simuler toute l’application ;
- afficher trop de textes ;
- introduire des détails techniques ;
- figer prématurément l’interface finale.

## 8. Exemple pour E1-US1

Objectif : illustrer la création et la gestion d’un domaine de connaissance.

Concept représenté :

```txt
Utilisateur
→ Créer un nouveau domaine
→ Le domaine apparaît dans la liste des grands domaines
→ L’utilisateur peut gérer et faire évoluer ce domaine
```

Exemples de grands domaines :

- Informatique ;
- Mathématiques ;
- Langues ;
- Sciences ;
- Arts & Culture ;
- Développement personnel.

Bénéfices à afficher :

- organiser ses connaissances ;
- suivre sa progression ;
- personnaliser chaque domaine ;
- avoir une vue claire ;
- faire évoluer ses domaines dans le temps.

## 9. Prompt de référence

```txt
Créer une infographie claire au format 16:9, sur fond blanc, style moderne SaaS pédagogique, proche d’un schéma PowerPoint professionnel.

Le visuel doit illustrer la user story suivante : [ID + titre].

Ce n’est pas une maquette d’interface finale, mais une image de compréhension produit.

Structure souhaitée :
- titre en haut ;
- sous-titre court ;
- 3 étapes centrales reliées par des flèches ;
- icônes simples ;
- exemples métier réalistes ;
- bloc de bénéfices utilisateur en bas.

Style :
- propre ;
- aéré ;
- lisible ;
- professionnel ;
- couleurs bleu/violet avec accents verts/oranges ;
- texte en français ;
- éviter les détails d’interface trop précis.
```

## 10. Règle importante

Chaque image doit expliquer une intention produit, pas figer une solution d’interface.

Les visuels servent à faciliter la compréhension du backlog, à aligner la réflexion PO et à rendre les user stories plus parlantes.
