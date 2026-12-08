# E1-US07 — Déplacer un élément de connaissance

## Intention utilisateur

En tant qu'utilisateur, je veux déplacer un élément de connaissance afin de corriger l'organisation de mon cours ou de ma bibliothèque.

## Source backlog

| Élément | Valeur |
|---|---|
| Feature source | E1-F4 — Modifier, déplacer et supprimer les éléments de connaissance |
| Priorité | P0 |
| Statut détaillé | Prêt pour découpage en tickets |
| Module externe | Aucun |

## Définition produit

Déplacer un élément signifie changer son parent ou son ordre parmi les éléments du même niveau.

Le déplacement doit toujours respecter la hiérarchie principale :

1. domaine
2. cours
3. module
4. chapitre
5. section
6. notion

## Déplacements autorisés

| Élément déplacé | Destination autorisée |
|---|---|
| Cours | Un autre domaine |
| Module | Un autre cours |
| Chapitre | Un autre module |
| Section | Un autre chapitre |
| Notion | Une autre section |

## Déplacements non autorisés

| Élément déplacé | Destination refusée |
|---|---|
| Domaine | Un cours, module, chapitre, section ou notion |
| Cours | Un module, chapitre, section ou notion |
| Module | Un domaine, chapitre, section ou notion |
| Chapitre | Un domaine, cours, section ou notion |
| Section | Un domaine, cours, module ou notion |
| Notion | Un domaine, cours, module ou chapitre |

## Données produit attendues

| Donnée | Obligatoire | Règle |
|---|---:|---|
| Élément concerné | Oui | Élément de connaissance, tag, lien, arbre ou vue concerné par l'action “Déplacer un élément de connaissance”. |
| Contexte | Oui | Parent, branche, notion, tag ou périmètre dans lequel l'action s'applique. |
| Résultat visible | Oui | État affiché à l'utilisateur après l'action ou l'affichage. |
| Décision utilisateur | Non | Confirmation, choix, filtre, navigation ou annulation selon l'action. |

## Règles métier

- Déplacer un élément déplace aussi ses enfants.
- Déplacer un élément conserve ses tags.
- Déplacer une notion conserve ses liens simples.
- Déplacer une notion conserve ses sources associées.
- Le nom de l'élément déplacé est conservé si aucun homonyme n'existe dans le nouveau parent.
- Si le nouveau parent contient déjà un élément frère au même nom, l'utilisateur choisit un nom différencié avant déplacement.
- Déplacer un élément peut changer son contexte d'affichage dans l'arbre.
- Le nouvel emplacement doit être clairement affiché avant confirmation.
- Un élément ne peut pas être déplacé dans lui-même ni dans l'un de ses descendants.

## Parcours nominal

1. L'utilisateur sélectionne un élément déplaçable.
2. Il choisit une destination compatible.
3. Il voit le nouvel emplacement attendu.
4. Il confirme.
5. L'élément apparaît à son nouvel emplacement.
6. Ses enfants, tags, liens et sources restent conservés.

## Cas limites

- Si la destination choisie n'est pas compatible avec le type d'élément, le déplacement est refusé.
- Si l'utilisateur annule avant confirmation, rien ne change.
- Si le nouveau parent contient déjà un élément frère au même nom, le déplacement demande un nom distinct.
- Si une notion déplacée avait des liens avec des notions de son ancien contexte, les liens restent valides tant que les notions existent.

## Critères d'acceptation

- L'utilisateur peut déplacer un cours vers un autre domaine.
- L'utilisateur peut déplacer un module vers un autre cours.
- L'utilisateur peut déplacer un chapitre vers un autre module.
- L'utilisateur peut déplacer une section vers un autre chapitre.
- L'utilisateur peut déplacer une notion vers une autre section.
- Les déplacements invalides sont empêchés.
- Les enfants d'un élément déplacé suivent cet élément.
- Les tags, liens simples et sources associées sont conservés.

## Notes de réalisation (pilote local)

Réalisé : déplacement de chapitres, de sections et de notions **à l'intérieur d'un même cours**, depuis la structure du cours.

Déplacement d'une notion : l'identifiant, le contenu, la date de création, les sources citées, les tags, les liens (sens conservé), les sources rattachées et la note personnelle sont conservés. Les liens, rattachements et notes, enregistrés avec la section, sont rattachés à la nouvelle section via un journal d'intention repris au démarrage en cas d'interruption. Les tags, sessions de révision, reports et preuves d'apprentissage dépendent de l'identifiant de la notion et ne changent pas.

Limites connues :

- Non pris en charge pour l'instant : cours vers un autre domaine, module vers un autre cours, notion vers une section d'un autre cours (refusé).
- Les adresses déjà ouvertes contenant l'ancienne section (onglet de lecture, lien direct vers une notion) répondent « introuvable » : il faut rouvrir la notion depuis la structure.
- Pendant le déplacement (quelques millisecondes), les lectures et écritures de notions, liens et rattachements attendent sa fin ; elles ne voient jamais un état à moitié déplacé.
- Le quiz de révision s'appuie sur les références d'origine de la section : après déplacement, ce sont celles de la nouvelle section qui s'appliquent. Les sessions déjà commencées gardent leur contenu.
- Le formulaire relit la notion sur le serveur (avec les destinations) à chaque ouverture et à chaque revérification : la révision et le nom envoyés sont ceux qui viennent d'être lus, jamais ceux de la liste affichée. Un refus « notion modifiée » (`NOTION_MOVE_CHANGED`) ou « introuvable » retire le bouton de confirmation jusqu'à une revérification.
- Le brouillon local non enregistré de l'éditeur suit la notion dans le même onglet seulement ; l'éditeur doit être fermé pour déplacer la notion. Après un déplacement confirmé, la révision et le nom renvoyés par le serveur deviennent la base du brouillon uniquement s'il reposait exactement sur la révision vérifiée et si le nom n'a pas été modifié des deux côtés : le brouillon est alors « récupéré » et un nom non modifié localement prend le nouveau nom. Sinon la base d'origine est gardée et l'éditeur signale un conflit (aucune saisie écrasée, aucune autre modification serveur présentée comme sûre). Un brouillon différent déjà présent à destination n'est jamais écrasé ; la copie d'origine reste alors en session sans être proposée.
- Si une étape échoue (`NOTION_MOVE_UNFINISHED`, 503), le journal est conservé. Jusqu'à sa reprise réussie, les lectures et écritures concernées sont refusées : notions du cours concerné, liens et rattachements de sources (qui peuvent pointer d'un cours à l'autre). Chacune de ces requêtes retente d'abord la reprise, également faite au redémarrage. Le reste de l'application reste utilisable. Côté interface, toute issue incertaine (503, erreur serveur, connexion perdue) n'offre pas de nouvelle confirmation de la même demande : le brouillon local est proposé aux deux emplacements (base inchangée, donc ouverte en conflit si la notion a bougé), les deux sections sont rechargées et un bouton « Recharger les sections concernées » reste disponible ; une nouvelle tentative passe par une revérification complète.
- Aucune route HTTP ne supprime une section, un chapitre, un module, un cours ou un domaine, et les déplacements de structure restent dans le cours (identifiants de section inchangés) : aucune autre écriture ne peut invalider un journal en attente, elles ne sont donc pas bloquées. Toute future route de suppression ou de déplacement inter-cours devra passer par la même barrière.
- Portée : un seul processus API par dossier de données, comme pour tous les stockages fichier. Avec `KNOWLEDGE_STORAGE_DRIVER=postgres`, seuls domaines et cours sont en base ; structures, notions, liens, rattachements, notes et journal restent dans le dossier de données. Plusieurs processus API partageant une base ne sont pas pris en charge.
- Le journal n'est abandonné sans reprise que si les données prouvent que rien n'a bougé (notion encore seule à son origine). Un journal illisible ou un état non prouvable est conservé tel quel et bloque les mêmes requêtes : une vérification manuelle du dossier `notion-moves` est alors nécessaire.
- Durabilité : les fichiers et dossiers sont synchronisés (fsync) à chaque étape, ce qui couvre un arrêt brutal du processus. Aucune garantie n'est donnée en cas de coupure de courant ou de panne disque (sur macOS, fsync ne vide pas le cache du disque).
