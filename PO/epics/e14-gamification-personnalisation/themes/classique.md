# Épique thème — Classique

Identifiant technique : `classic` · Cadre : [E14-US09](../e14-us09-cadrer-des-epiques-dediees-par-theme.md) · Règles communes : [README](./README.md)

## Univers

- Ambiance : Sobre et neutre : le vocabulaire scolaire habituel, pour qui ne veut pas d’univers.
- Phrase affichée sous les points : « Chaque action utile te fait progresser. »
- Métaphore : Une notion est une notion.

## Récompenses

Grades (un tous les 3 niveaux, à partir du niveau 1) :

| Rang | Grade | Dès le niveau |
|---:|---|---:|
| 1 | Débutant | 1 |
| 2 | Apprenti | 4 |
| 3 | Initié | 7 |
| 4 | Confirmé | 10 |
| 5 | Expert | 13 |
| 6 | Maître | 16 |

Badges (la règle ne change pas avec le thème) :

| Règle | Nom dans ce thème |
|---|---|
| Terminer un premier exercice de révision. | Premier pas |
| Terminer 50 exercices de révision. | Assidu |
| Donner 25 réponses justes ou rappels « Retenu ». | Tir précis |
| Marquer 10 notions comme lues. | Lecteur |
| Avoir 5 notions « maîtrisées » ou « avancées ». | Maître des notions |
| Vaincre le boss d’un chapitre. | Tueur de boss |
| Vaincre le boss de 5 chapitres différents. | Chasseur de boss |
| Atteindre une série souple de 7 jours actifs. | Régulier |

- Titre des quêtes : « Quêtes du jour »
- Titre des badges : « Badges »

## Carte

- Titre de la carte de progression : « Carte de progression »
- Lien depuis Mon espace : « Ouvrir la carte de progression »
- Chapitre validé (80 % des notions maîtrisées et moyenne de 80) : « Chapitre validé »

## Boss

- Nom du boss de chapitre : « Boss »
- Victoire : « Boss vaincu ! »
- Échec : « Le boss résiste »
- Drapeau sur la carte : « Boss vaincu »
- Liste dans Mon espace : « Boss vaincus »

## Décorations

Objets de la boutique (E14-US12) : plante verte, fanion, cadre doré, lampe de lecture, bannière étoilée, étagère à trophées, communs à tous les thèmes.

## Règles narratives

- Aucun récit : seulement des libellés clairs. C’est le thème de référence pour les tests et la documentation.
- Les règles communes du [README](./README.md) s’appliquent.

## Critères d’acceptation

- Le thème se choisit dans Mon espace et reste choisi après rechargement (E14-US07).
- Grades, badges, quêtes, carte et boss utilisent les mots ci-dessus (E14-US08, E14-US10).
- Les mots de cette fiche et ceux de `apps/web/src/domains/gamification-theme.ts` sont identiques : le test `gamification-theme.test.mjs` le vérifie.
