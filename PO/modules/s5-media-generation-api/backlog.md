# S5 — Media Generation API

## Objectif

Transformer un texte ou contenu pédagogique en média réutilisable : audio, visuel ou vidéo simple.

## Positionnement

S5 est un module de génération média. Il transforme un texte ou script en audio, visuel pédagogique ou vidéo simple.

## Responsabilités

| Responsabilité | Description |
|---|---|
| Audio | Générer un fichier audio à partir d'un texte. |
| Visuel | Générer une image, illustration, schéma ou infographie simple. |
| Vidéo simple | Composer une vidéo légère avec voix off, textes courts et visuels. |
| Manifeste | Retourner la description des segments et assets générés. |
| Suivi | Exposer un statut de job pour les générations longues. |

## Features

| ID | Feature | Priorité | Statut |
|---|---|---:|---|
| S5-F1 | Générer un audio depuis un texte | P2 | Extension |
| S5-F2 | Générer un visuel pédagogique simple | P2 | Extension |
| S5-F3 | Générer une vidéo simple avec voix off | P3 | Extension |
| S5-F4 | Retourner un manifeste média | P3 | Extension |
| S5-F5 | Suivre le statut d'un job média | P3 | Extension |

## Épiques

| ID | Épique | Objectif |
|---|---|---|
| S5-E1 | Génération audio | Produire une version audio d'un contenu. |
| S5-E2 | Génération de visuels pédagogiques | Produire des images ou schémas simples. |
| S5-E3 | Génération de vidéo simple | Composer une vidéo légère avec texte, visuels et voix off. |

---

## User stories détaillées

## S5-E1 — Génération audio

### Objectif

Produire un fichier audio à partir d'un texte fourni par le consommateur d'API.

### User stories

#### S5-E1-US1 — Générer un audio depuis un texte

En tant que consommateur d'API, je veux envoyer un texte afin de recevoir une version audio.

**Entrée**

```ts
{
  input: { text: string; title?: string },
  outputs: ["audio"],
  options?: { voice?: string; language?: string; format?: "mp3" | "wav" }
}
```

**Sortie**

```ts
{
  assets: Array<{ kind: "audio"; url: string; durationSec: number }>
}
```

**Règles**

- Le texte fourni est conservé comme référence.
- La ponctuation peut être normalisée pour améliorer la diction.
- La réponse retourne une durée.
- Le choix de voix doit être explicite ou utiliser une valeur par défaut.

**Critères d'acceptation**

- Un texte valide retourne un asset audio.
- Un texte vide est refusé.
- Le format demandé est respecté si supporté.

---

## S5-E2 — Génération de visuels pédagogiques

### Objectif

Produire des visuels simples à partir d'un texte ou d'une consigne fournie.

### User stories

#### S5-E2-US1 — Générer un visuel pédagogique

En tant que consommateur d'API, je veux générer une image ou un schéma simple afin d'illustrer un contenu.

**Entrée**

```ts
{
  input: { text: string; title?: string },
  outputs: ["image"],
  options?: {
    visualStyle?: "diagram" | "illustration" | "schematic" | "infographic",
    language?: string
  }
}
```

**Sortie**

```ts
{
  assets: Array<{ kind: "image"; url: string; prompt?: string }>
}
```

**Règles**

- Un visuel qui ajoute une information non fournie doit le signaler.
- Pour les schémas avec texte, les textes longs dans l'image sont limités.
- La réponse contient le prompt ou la description utilisée.

**Critères d'acceptation**

- Un visuel est retourné pour une consigne valide.
- Le style demandé influence le rendu.
- Le prompt ou la description utilisée est conservé.

---

## S5-E3 — Génération de vidéo simple

### Objectif

Composer une vidéo légère à partir d'un texte, d'une voix off et de visuels simples.

### User stories

#### S5-E3-US1 — Générer une vidéo simple

En tant que consommateur d'API, je veux transformer un contenu en vidéo simple afin de proposer un format regardable.

**Entrée**

```ts
{
  input: { text: string; title?: string },
  outputs: ["simple_video"],
  options?: {
    voice?: string,
    visualStyle?: "diagram" | "illustration" | "schematic" | "infographic",
    format?: "mp4",
    resolution?: "720p" | "1080p"
  }
}
```

**Sortie**

```ts
{
  jobId?: string,
  assets: Array<{ kind: "simple_video"; url: string; manifest?: object }>
}
```

**Règles**

- Une vidéo simple est composée de voix off, textes courts, images ou schémas.
- Le montage reste limité à voix off, textes courts, images ou schémas.
- Aucun avatar ou animation complexe n'est généré.
- Le manifeste doit permettre de comprendre les segments utilisés.

**Critères d'acceptation**

- Un job peut être créé pour une vidéo longue.
- Une vidéo terminée retourne une URL.
- Le manifeste contient les segments ou assets utilisés.
- Une erreur de génération retourne un statut exploitable.
