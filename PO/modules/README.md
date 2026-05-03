# Modules externes — Backlogs PO autonomes

Ce dossier détaille les modules externes identifiés dans `PO/modules-techniques-codex.md`.

Objectif : transformer chaque module réutilisable en backlog PO autonome, exploitable par un développeur ou une IA sans connaître l'application qui consommera le module.

## Règles de découpage

- Un module externe est une API réutilisable dans plusieurs applications.
- Un module externe décrit son propre comportement sans supposer l'existence d'une application précise.
- Les données d'entrée et de sortie doivent être compréhensibles sans connaître un produit particulier.
- Les règles doivent expliquer ce que l'API accepte, produit, refuse ou signale.
- Les décisions métier propres à un produit ne sont pas décrites ici.

## Modules couverts

| Module | Dossier | Statut |
|---|---|---|
| S1 — Document Intelligence API | `s1-document-intelligence-api` | Prioritaire |
| S2 — Semantic Index API | `s2-semantic-index-api` | Prioritaire |
| S3 — Learning Content API | `s3-learning-content-api` | Prioritaire |
| S4 — Research & Critique API | `s4-research-critique-api` | Plus tard |
| S5 — Media Generation API | `s5-media-generation-api` | Optionnel |

## Structure par module

Chaque module contient :

```txt
module/
└── backlog.md
```

Chaque `backlog.md` contient :

- la vision du module ;
- ses responsabilités ;
- ses features ;
- les épiques ;
- les user stories détaillées en fin de fichier.
