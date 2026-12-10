# E14-US09 — Épiques dédiées par thème

Chaque thème majeur de gamification a sa fiche d’épique : univers, récompenses, carte, décorations et règles narratives.
Un thème change **les mots et l’habillage**, jamais les règles : les mêmes actions rapportent les mêmes XP et les mêmes
pièces dans tous les thèmes, et la maîtrise (E10) reste la seule mesure pédagogique.

| Thème | Fiche | Identifiant technique | État |
|---|---|---|---|
| Classique | [classique.md](./classique.md) | `classic` (par défaut, rien n’est enregistré) | Livré (E14-US07, US08, US10) |
| Aventure | [aventure.md](./aventure.md) | `adventure` | Livré (vocabulaire, E14-US07, US08, US10) ; extensions cadrées |
| Espace | [espace.md](./espace.md) | `space` | Livré (vocabulaire, E14-US07, US08, US10) ; extensions cadrées |
| Jardin | [jardin.md](./jardin.md) | `garden` | Livré (vocabulaire, E14-US07, US08, US10) ; extensions cadrées |

## Gabarit commun d’une épique thème

Chaque fiche suit le même plan, pour qu’un nouveau thème se cadre en remplissant les mêmes cases :

1. **Univers** : la phrase d’ambiance affichée sous les points, le ton, ce que représente une notion.
2. **Récompenses** : six grades (un tous les 3 niveaux, à partir du niveau 1), le nom de chacun des 8 badges, le titre des quêtes et des badges.
3. **Carte** : le titre de la carte de progression (E14-US10) et le nom d’un chapitre validé.
4. **Boss** : le nom du boss de chapitre, le verdict de victoire et d’échec, le drapeau « boss vaincu ».
5. **Décorations** : l’habillage proposé pour les objets de la boutique (E14-US12, E14-US13).
6. **Règles narratives** : ce que le thème peut raconter et ce qu’il ne doit jamais faire.

## Règles narratives communes à tous les thèmes

- Le récit accompagne une action réelle (révision, lecture, boss) ; il n’invente jamais de progrès.
- Aucun texte ne culpabilise : une série arrêtée ou un boss qui résiste invite à reprendre, sans punition.
- Un changement de thème garde toutes les récompenses : seuls leurs noms changent, et chaque badge garde sa règle visible.
- Les noms restent courts, lisibles par un lecteur d’écran, et accordés en genre et en nombre.
- Pas d’univers emprunté à une œuvre existante : chaque thème est générique (aventure, espace, jardin).

## Source de vérité

Le vocabulaire livré vit dans `apps/web/src/domains/gamification-theme.ts` (`themes`) et les règles des badges dans
`gamification-model.ts`. Une fiche qui change un mot doit changer le code dans la même PR (et inversement) : le test E14-US09 de
`apps/web/src/domains/gamification-theme.test.mjs` compare, ligne à ligne, le titre, la phrase d’univers, les grades et leurs
niveaux, chaque badge avec sa règle, les titres, la carte et le boss de chaque fiche avec le code, et échoue au moindre écart.
Les parties Univers (hors phrase), Décorations et Règles narratives sont du cadrage et ne sont pas vérifiées.

## Extensions cadrées (non livrées)

Elles sont décrites dans chaque fiche et restent à prioriser par le PO :

- palette de couleurs et icônes propres au thème (aujourd’hui : vocabulaire seulement) ;
- objets de boutique exclusifs à un thème ;
- fond illustré de la carte de progression ;
- quêtes du jour formulées dans l’univers (aujourd’hui : seul leur titre change).
