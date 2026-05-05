# E1-US05 — Créer et renseigner une notion

## Intention utilisateur

En tant qu'utilisateur, je veux créer une notion dans une section afin d'identifier précisément une unité d'apprentissage à comprendre, réviser et maîtriser.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F3 — Créer des modules, chapitres, sections et notions |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Une notion est le plus petit élément pédagogique de la hiérarchie principale. Elle représente une idée, une règle, un concept, une méthode, un fait ou un savoir-faire que l'utilisateur peut apprendre.

Exemples de notions :

- Clé primaire
- Normalisation en base de données
- Théorème de Bayes
- Accord du participe passé
- Révolution industrielle

Une notion n'est pas un tag. Une notion appartient à une section. Un tag sert à classer transversalement plusieurs contenus.

Une notion peut contenir une structure interne de lecture quand son contenu est long : titres, sous-titres, paragraphes, listes ou blocs d'exemples. Cette structure sert uniquement à rendre la notion plus lisible. Elle ne crée pas de nouveaux éléments dans la hiérarchie principale.

La création et l'édition d'une notion doivent s'appuyer sur une expérience d'éditeur de contenu riche, proche d'un document moderne : l'utilisateur écrit, structure et réorganise le contenu de la notion dans un même espace d'édition.

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Section de rattachement | Oui | La notion doit appartenir à une section existante. |
| Nom de la notion | Oui | Doit désigner clairement l'unité à apprendre. |
| Définition courte | Non | Explique la notion en quelques phrases. |
| Explication | Non | Développe la notion. |
| Contenu éditorial | Non | Contenu principal de la notion, rédigé et structuré dans un éditeur riche. |
| Structure interne de lecture | Non | Organise le contenu long avec titres, sous-titres, paragraphes, listes ou blocs. |
| Exemple | Non | Illustre la notion. |
| Piège ou confusion fréquente | Non | Aide à éviter une erreur courante. |
| Source associée | Non | Indique l'origine de l'information quand elle existe. |

## Règles métier

- Une notion ne peut être créée que dans une section.
- Une notion peut être créée avec son nom uniquement.
- Dans une même section, deux notions ne peuvent pas avoir le même nom.
- Si une notion du même nom existe déjà dans la section, l'utilisateur doit choisir un autre nom.
- Le produit peut proposer un nom différencié, par exemple en ajoutant un numéro ou une précision au nom saisi.
- Les détails d'une notion peuvent être complétés plus tard.
- Une notion peut être évaluée, révisée et maîtrisée par les épiques dédiées.
- Une notion reste un élément unitaire de connaissance, même si son contenu interne est structuré.
- La notion est éditée dans un éditeur riche permettant de rédiger et structurer son contenu.
- La structure interne peut contenir des titres, sous-titres, paragraphes, listes et blocs d'exemples.
- L'éditeur de notion permet au minimum les blocs suivants : paragraphe, titre, sous-titre, liste, exemple, point d'attention et citation ou extrait de source.
- Les blocs internes peuvent être réordonnés dans le contenu de la notion.
- La structure interne sert à se repérer dans le contenu de la notion.
- Les titres et sous-titres internes d'une notion ne deviennent pas des sections, sous-sections ou notions séparées.
- Les éléments internes d'une notion ne sont pas affichés comme des niveaux de l'arbre.
- Une notion peut recevoir des tags.
- Une notion peut être liée à d'autres notions par des liens simples.
- Une notion peut avoir zéro, une ou plusieurs sources associées.
- Une source associée peut être un document, un livre, une page web, une vidéo, un audio, un extrait ou une connaissance générée par l'IA dans une autre épique.
- Si l'origine est une connaissance générée par l'IA, cette origine doit rester identifiable comme telle.

## Parcours nominal

1. L'utilisateur ouvre une section.
2. Il demande à créer une notion.
3. Il renseigne le nom de la notion.
4. La notion apparaît dans la section.
5. L'utilisateur peut ouvrir l'éditeur de notion.
6. Il peut rédiger et structurer le contenu avec des blocs internes.
7. Les modifications valides du contenu sont enregistrées automatiquement.
8. La notion devient disponible dans l'arbre, les tags, les liens simples et les affichages de maîtrise.

## Cas limites

- Si le nom est vide, la notion n'est pas créée.
- Si la section contient déjà une notion au même nom, la notion n'est pas créée avec ce nom.
- Si une source associée est absente, la notion reste valide.
- Si une source associée est renseignée, l'utilisateur doit pouvoir comprendre d'où vient l'information.

## Critères d'acceptation

- L'utilisateur peut créer une notion dans une section existante.
- Une notion peut être créée avec un nom uniquement.
- Le produit empêche la création de deux notions portant le même nom dans une même section.
- L'utilisateur peut corriger le nom ou accepter un nom différencié proposé.
- Une notion peut être créée avec seulement un nom ; la définition, l'explication, la structure interne, les exemples, les pièges et les sources peuvent être ajoutés plus tard.
- L'utilisateur peut éditer le contenu de la notion dans un éditeur riche.
- L'utilisateur peut ajouter des paragraphes, titres, sous-titres, listes, exemples, points d'attention et citations ou extraits de source.
- L'utilisateur peut réordonner les blocs internes du contenu.
- Les modifications valides du contenu sont enregistrées automatiquement.
- L'utilisateur peut structurer le contenu long d'une notion avec des titres et sous-titres internes.
- La notion reste un seul élément dans la hiérarchie principale.
- Les informations internes ne sont pas affichées comme des niveaux de l'arbre.
- La notion peut ensuite recevoir des tags.
- La notion peut ensuite être reliée à une autre notion.
- Une source associée, quand elle existe, reste consultable.
