import { foldText } from '../../s3/src/concept-qualification.ts';
import type { MasteryState } from './mastery.ts';
import type { ConceptAnalysis } from './semantic-analysis.ts';

/**
 * E11-US12 and E11-US13: the notions S2 found in one book chapter, set against what the learner already studies.
 * A candidate matches a library notion only when both titles are the same once folded (S3's comparison rule: case,
 * accents and punctuation ignored). Its category comes from the observed mastery of the matched notions; a candidate
 * with no match is unknown, never assumed mastered. Read-only: nothing is stored and no model is called.
 */
export type BookNotionCategory = 'mastered' | 'fragile' | 'learning' | 'not-started' | 'absent';
export type LibraryNotion = { domainId: string; courseId: string; sectionId: string; notionId: string; title: string;
  state: MasteryState; score: number | null; courseName: string };

export const bookNotionRules = {
  match: 'Même intitulé une fois la casse, les accents et la ponctuation ignorés.',
  mastered: 'Au moins une notion correspondante est maîtrisée ou approfondie.',
  fragile: 'Une notion correspondante est fragile, et aucune n’est maîtrisée.',
  learning: 'Une notion correspondante est en découverte ou en cours d’apprentissage.',
  notStarted: 'La notion est dans ta bibliothèque mais tu ne l’as jamais travaillée.',
  absent: 'Aucune notion de ta bibliothèque ne porte cet intitulé : elle est inconnue.',
} as const;

export function categorize(states: readonly MasteryState[]): BookNotionCategory {
  if (!states.length) return 'absent';
  if (states.some(state => state === 'mastered' || state === 'advanced')) return 'mastered';
  if (states.includes('fragile')) return 'fragile';
  if (states.some(state => state === 'discovery' || state === 'in-progress')) return 'learning';
  return 'not-started';
}

export function classifyBookNotions(analysis: ConceptAnalysis, library: readonly LibraryNotion[]) {
  const byTitle = new Map<string, LibraryNotion[]>();
  for (const notion of library) {
    const key = foldText(notion.title);
    if (key) byTitle.set(key, [...byTitle.get(key) ?? [], notion]);
  }
  const notions = analysis.candidates.map(candidate => {
    const all = byTitle.get(foldText(candidate.title)) ?? [], matches = all.slice(0, 5);
    return { title: candidate.title, ...(candidate.description ? { description: candidate.description } : {}),
      blockIds: [...new Set(candidate.citations.map(citation => citation.blockId))].slice(0, 8),
      category: categorize(all.map(match => match.state)), matchCount: all.length,
      matches: matches.map(({ domainId, courseId, sectionId, notionId, title, state, score, courseName }) =>
        ({ domainId, courseId, sectionId, notionId, title, state, score, courseName })) };
  });
  const count = (category: BookNotionCategory) => notions.filter(notion => notion.category === category).length;
  return { model: 'book-known-notions-v1' as const, rules: bookNotionRules, notions,
    summary: { mastered: count('mastered'), fragile: count('fragile'), learning: count('learning'), notStarted: count('not-started'), absent: count('absent') } };
}
