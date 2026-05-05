# Cadrage pour créer les épiques détaillées

Ce document sert de guide pour détailler les épiques du backlog principal dans `PO/epics/`.

Il doit être lu avant de créer ou compléter une épique détaillée. L'objectif est qu'un humain ou une IA puisse produire des user stories précises, cohérentes et directement exploitables par un développeur, sans inventer la vision produit.

## Principe central

Une user story détaillée décrit ce que l'action couvre.

Ce qui n'est pas écrit dans l'US n'appartient pas à son périmètre.

Il ne faut donc pas lister tout ce que l'action ne fait pas. Les exclusions sont infinies et rendent le backlog lourd, défensif et ambigu.

## Niveau attendu

Le backlog principal reste une vue de pilotage.

Le backlog détaillé doit lever les ambiguïtés produit :

- vocabulaire précis ;
- données attendues ;
- règles métier concrètes ;
- parcours nominal ;
- cas limites utiles ;
- critères d'acceptation vérifiables ;
- dépendances produit ou modules externes seulement quand elles sont nécessaires à l'US.

Le niveau de détail doit permettre à un développeur de comprendre exactement le comportement attendu, sans choisir lui-même la règle métier.

## Règles de rédaction

- Écrire en vocabulaire PO, pas en vocabulaire technique.
- Décrire le comportement produit attendu, pas la base de données, l'API, le framework ou les composants UI.
- Éviter les phrases défensives du type "cette action ne modifie pas X" quand X n'est pas dans le périmètre de l'action.
- Ne pas ajouter une section `Non couvert par cette US`.
- Ne pas faire référence à une épique future si la story peut être comprise seule.
- Mentionner une autre épique uniquement si l'US consomme directement une donnée ou un comportement venant de cette épique.
- Mentionner un module externe uniquement si l'US attend réellement une entrée ou une sortie de ce module.
- Préférer les règles positives : "dans une même section, deux notions ont des noms distincts" plutôt que des formulations longues et négatives.
- Les cas limites doivent concerner l'action décrite, pas des scénarios hors périmètre.
- Les critères d'acceptation doivent être concrets et vérifiables.

## Structure d'un dossier d'épique

Chaque épique détaillée doit avoir un dossier :

```txt
PO/epics/eX-nom-court-epique/
├── README.md
├── eX-us01-nom-court.md
├── eX-us02-nom-court.md
└── ...
```

Le `README.md` de l'épique contient :

- objectif détaillé ;
- positionnement ;
- vocabulaire de référence ;
- règles structurelles globales si elles sont utiles ;
- tableau de découpage des US détaillées ;
- lien vers chaque fichier US.

## Structure d'une US détaillée

Chaque fichier US doit suivre cette structure par défaut :

```md
# EX-USNN — Titre clair

## Intention utilisateur

En tant qu'utilisateur, je veux ... afin de ...

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | EX-FN — Nom de la feature |
| Priorité | P0/P1/P2/P3 |
| Statut détaillé | À cadrer / Découpé / Prêt pour tickets |
| Module externe | Aucun ou nom du module réellement utilisé |

## Définition produit

Définition claire de l'objet ou de l'action.

## Données produit attendues

Tableau des données utiles, avec caractère obligatoire ou optionnel.

## Règles métier

Règles positives et concrètes.

## Parcours nominal

Étapes principales du comportement attendu.

## Cas limites

Cas utiles liés à cette action.

## Critères d'acceptation

Résultats vérifiables.
```

La structure peut être adaptée si une US le justifie, mais elle doit rester lisible et homogène.

## Découper une feature trop large

Quand une feature du backlog principal est `À découper`, il faut créer plusieurs US détaillées.

Exemple de découpage attendu :

- créer ;
- modifier ;
- déplacer ;
- supprimer ;
- afficher ;
- filtrer ;
- résoudre une ambiguïté métier ;
- gérer un cas de conflit.

Une US doit rester centrée sur une action principale. Si une US contient plusieurs actions indépendantes, elle doit être divisée.

## Cadrer une feature floue

Quand une feature est `À cadrer`, il faut transformer le flou en règles produit.

À faire :

- définir les termes ;
- donner des exemples concrets ;
- préciser les données manipulées ;
- préciser les choix utilisateur ;
- préciser les cas d'erreur utiles ;
- préciser le résultat visible attendu.

À éviter :

- laisser un terme métier sans définition ;
- utiliser "à voir", "à définir", "selon besoin" ;
- transférer la décision au développeur ;
- compenser le flou par des références à d'autres épiques.

## Détailler une extension

Une feature `Extension` doit être détaillée comme les autres, même si elle n'est pas prioritaire.

Elle doit préciser :

- le besoin ;
- les règles produit ;
- le comportement attendu ;
- les critères d'acceptation ;
- les dépendances éventuelles.

La priorité peut rester P2 ou P3, mais le contenu ne doit pas rester vague.

## Gestion des noms et doublons

Quand deux objets sont dans le même parent direct, la règle de nommage doit être claire.

Exemples :

- deux cours d'un même domaine ne peuvent pas avoir le même nom ;
- deux notions d'une même section ne peuvent pas avoir le même nom ;
- le produit peut proposer un nom différencié avec un numéro ou une précision ;
- des objets situés dans des parents différents peuvent porter le même nom si leur contexte les distingue.

Il faut éviter les règles ambiguës du type "l'utilisateur pourra les distinguer" si le produit ne prévoit pas vraiment cette distinction.

## Création, modification et suppression

Les comportements ne doivent pas être mélangés.

- Créer : l'utilisateur ajoute un nouvel objet.
- Modifier : l'utilisateur change les informations propres d'un objet existant.
- Déplacer : l'utilisateur change la position ou le parent d'un objet.
- Supprimer : l'utilisateur retire un objet de la bibliothèque active.

Pour les modifications de contenu, privilégier une logique moderne d'enregistrement automatique :

- les modifications valides sont enregistrées automatiquement ;
- l'utilisateur voit l'état d'enregistrement ;
- les champs obligatoires restent signalés quand ils sont invalides.

Les actions à risque, comme supprimer, déplacer ou fusionner, peuvent demander une confirmation explicite.

## Éditeur riche pour les contenus longs

Quand une US concerne le contenu d'une notion ou d'un contenu long, prévoir une expérience d'édition riche.

Règles PO attendues :

- l'utilisateur peut rédiger dans un espace d'édition unique ;
- le contenu peut être structuré en blocs internes ;
- les blocs minimum peuvent être : paragraphe, titre, sous-titre, liste, exemple, point d'attention, citation ou extrait de source ;
- les blocs internes peuvent être réordonnés ;
- la structure interne sert à la lisibilité ;
- elle ne crée pas de nouveaux niveaux dans la hiérarchie pédagogique principale.

Il ne faut pas imposer une technologie précise dans le backlog PO.

## Dépendances entre épiques

Une dépendance doit être utile au comportement décrit.

Bonne pratique :

- "E1 affiche une donnée de maîtrise fournie par E10" si l'US est un affichage de maîtrise.

À éviter :

- parler de E10 dans une US de création de cours si l'US peut simplement dire que le cours possède un niveau cible ;
- parler de génération IA dans une US de création manuelle si l'action décrite est uniquement manuelle ;
- rappeler toutes les frontières du backlog principal dans chaque US.

## Modules externes

Un module externe doit être cité seulement si l'US l'utilise vraiment.

Le backlog général contient une colonne `Module externe` dans les tableaux de features. Cette valeur doit servir de référence lors de la création des US détaillées.

Exemples :

- S2 peut être cité si l'US demande de proposer des tags proches ou résoudre une ambiguïté sémantique.
- S3 peut être cité si l'US demande de générer un contenu pédagogique.
- S4 peut être cité si l'US demande une recherche externe ou une critique de fraîcheur.

Le module ne doit pas être cité pour signaler une possibilité future abstraite.

Dans une US détaillée :

- `Aucun` signifie que la story est couverte par l'application Knowledge ;
- `Sx` signifie que la story attend une capacité réelle de ce module ;
- `Sx optionnel` signifie que la story reste applicative, mais que le module peut aider pour une suggestion ou une comparaison.

## Cas limites

Un cas limite doit décrire ce qui se passe dans une situation plausible liée à l'action.

Bons cas limites :

- nom vide ;
- parent obligatoire absent ;
- doublon dans le même parent ;
- contenu long ;
- source absente ;
- choix utilisateur annulé sur une action à risque.

Mauvais cas limites :

- rappeler qu'une autre épique ne se lance pas ;
- expliquer que des données hors action ne sont pas modifiées ;
- lister des effets secondaires inexistants.

## Critères d'acceptation

Un critère d'acceptation doit pouvoir être vérifié.

Bon exemple :

- L'utilisateur peut créer une notion avec un nom dans une section existante.
- Le produit empêche deux notions d'une même section d'avoir le même nom.
- L'utilisateur peut structurer le contenu d'une notion avec des titres et sous-titres internes.

Mauvais exemple :

- La notion est bien gérée.
- Le système est cohérent.
- L'interface est intuitive.

## Checklist avant de terminer une épique détaillée

- Chaque feature du backlog principal est couverte par au moins une US détaillée.
- Les features `À découper` sont réellement découpées.
- Les features `À cadrer` ont des règles métier concrètes.
- Les extensions sont détaillées même si elles restent non prioritaires.
- Les US ne contiennent pas de section `Non couvert`.
- Les US ne listent pas des non-actions évidentes.
- Les dépendances vers autres épiques sont limitées aux vrais besoins.
- Les modules externes sont cités seulement quand ils sont utilisés.
- Les cas limites concernent l'action décrite.
- Les critères d'acceptation sont vérifiables.
- Le document reste en vocabulaire PO.
- `git diff --check` passe sans erreur.
