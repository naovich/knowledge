import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { type AssessmentEntry, assessNotion, chapterValidated, type FragilityReason, type NotionProgress, summarize } from './mastery.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';
import type { makeReadingMarkStore } from './reading-marks.ts';
import type { BossVictory } from './boss-victories.ts';

type Stores = {
  domains: Pick<DomainStore, 'list'>;
  courses: Pick<CourseStore, 'list'>;
  structure: Pick<CourseStructureStore, 'list'>;
  notions: Pick<NotionStore, 'list'>;
  reading: Pick<Awaited<ReturnType<typeof makeReadingMarkStore>>, 'read'>;
  assessments: () => Promise<AssessmentEntry[]>;
  /** E14-US04: chapter bosses beaten (optional: no store, no boss reward). */
  bossVictories?: () => Promise<BossVictory[]>;
};
export type FragileNotion = {
  domainId: string; courseId: string; sectionId: string; notionId: string; title: string;
  context: [string, string, string, string, string]; score: number; reasons: FragilityReason[];
};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
/** E14-US01: visible, fixed rules; a level every `perLevel` points. */
export const xpRules = { exercise: 10, success: 5, read: 5, mastered: 20, boss: 50, perLevel: 100 } as const;
/**
 * E14-US10: notions listed on the progress map at most, to bound the response size. The server still reads the whole
 * library (like the XP), so every summary counts all notions.
 */
export const mapNotionLimit = 2000;

/** Mastery progression aggregated by chapter, course and domain (E10-US07, E10-US09). Read-only. */
export function makeProgress(stores: Stores) {
  async function courseRows(domainId: string, courseId: string, entries: readonly AssessmentEntry[], fragileOnly = false) {
    const nodes = await stores.structure.list(domainId, courseId);
    const byId = new Map(nodes.map(node => [node.id, node]));
    const chapterOf = (id: string) => {
      for (let node = byId.get(id), guard = 0; node && guard < 16; node = byId.get(node.parentId), guard++)
        if (node.kind === 'chapter') return node.id;
      return null;
    };
    const byNotion = Map.groupBy(entries, entry => entry.notionId);
    const notions = [];
    // Positions are relative to a parent: walk the tree in reading order.
    const children = Map.groupBy(nodes, node => node.parentId);
    const ordered: typeof nodes = [];
    const walk = (parentId: string, depth: number) => {
      for (const node of [...(children.get(parentId) ?? [])].sort((a, b) => a.position - b.position)) {
        ordered.push(node);
        if (depth < 16) walk(node.id, depth + 1);
      }
    };
    walk(courseId, 0);
    for (const section of ordered.filter(node => node.kind === 'section')) {
      for (const notion of await stores.notions.list(domainId, courseId, section.id)) {
        const answers = byNotion.get(notion.id) ?? [];
        // Without any recorded answer a notion can be neither scored nor fragile: only the read marker remains.
        if (fragileOnly && !answers.length) continue;
        const reading = await stores.reading.read({ courseId, notionId: notion.id });
        const { mastery, fragility } = assessNotion(answers, reading.status === 'read');
        notions.push({ notionId: notion.id, name: notion.name, title: notion.title?.trim() || notion.name, sectionId: section.id, chapterId: chapterOf(section.id), mastery, fragility,
          read: reading.status === 'read', readAt: reading.history.recent.filter(event => event.kind === 'marked-read').map(event => event.at) });
      }
    }
    return { nodes, ordered, notions };
  }

  return {
    async course(domainId: string, courseId: string) {
      if (!uuid.test(domainId) || !uuid.test(courseId)) throw new ApiError(400, 'INVALID_PROGRESS_SCOPE', 'Choisis un cours de ta bibliothèque.');
      const course = (await stores.courses.list(domainId)).find(item => item.id === courseId);
      if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe plus dans ce domaine.');
      const { nodes, notions } = await courseRows(domainId, courseId, await stores.assessments());
      const chapters = nodes.filter(node => node.kind === 'chapter').map(chapter => {
        const summary = summarize(notions.filter(row => row.chapterId === chapter.id));
        return { chapterId: chapter.id, name: chapter.name, summary, validated: chapterValidated(summary) };
      });
      // Modules and sections aggregate like chapters (E1-US20 shows them in the structure; E1 computes nothing).
      const byId = new Map(nodes.map(node => [node.id, node]));
      const within = (ancestorId: string, sectionId: string) => {
        for (let node = byId.get(sectionId), guard = 0; node && guard < 16; node = byId.get(node.parentId), guard++)
          if (node.id === ancestorId) return true;
        return false;
      };
      const modules = nodes.filter(node => node.kind === 'module').map(module => ({
        moduleId: module.id, name: module.name, summary: summarize(notions.filter(row => within(module.id, row.sectionId))),
      }));
      const sections = nodes.filter(node => node.kind === 'section').map(section => ({
        sectionId: section.id, name: section.name, summary: summarize(notions.filter(row => row.sectionId === section.id)),
      }));
      return {
        model: 'mastery-v1' as const, courseId, courseName: course.name, targetLevel: course.level,
        summary: summarize(notions), modules, chapters, sections,
        notions: notions.map(({ title: _title, fragility: _fragility, read: _read, readAt: _readAt, mastery: { history: _history, ...mastery }, ...row }) => ({ ...row, mastery })),
      };
    },
    /**
     * Fragile notions of the library, of a domain or of a course, with their place in the hierarchy (E1-US21 shows
     * them; this module alone decides fragility). Read-only; capped at 60 rows, lowest scores first.
     */
    async fragile(scope: { domainId?: string; courseId?: string }) {
      if ((scope.domainId !== undefined && !uuid.test(scope.domainId)) ||
        (scope.courseId !== undefined && (scope.domainId === undefined || !uuid.test(scope.courseId))))
        throw new ApiError(400, 'INVALID_PROGRESS_SCOPE', 'Choisis un domaine ou un cours de ta bibliothèque.');
      const entries = await stores.assessments();
      const rows: FragileNotion[] = [];
      let found = !scope.domainId;
      for (const domain of await stores.domains.list()) {
        if (scope.domainId && domain.id !== scope.domainId) continue;
        const courses = await stores.courses.list(domain.id);
        if (scope.courseId && !courses.some(course => course.id === scope.courseId))
          throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe plus dans ce domaine.');
        found = true;
        for (const course of courses) {
          if (scope.courseId && course.id !== scope.courseId) continue;
          const { nodes, notions } = await courseRows(domain.id, course.id, entries, true);
          const byId = new Map(nodes.map(node => [node.id, node]));
          for (const row of notions) {
            if (row.mastery.state !== 'fragile') continue;
            const section = byId.get(row.sectionId), chapter = section && byId.get(section.parentId);
            const module = chapter?.kind === 'chapter' ? byId.get(chapter.parentId) : undefined;
            if (!section || !chapter || module?.kind !== 'module' || module.parentId !== course.id) continue;
            rows.push({ domainId: domain.id, courseId: course.id, sectionId: row.sectionId, notionId: row.notionId, title: row.title,
              context: [domain.name, course.name, module.name, chapter.name, section.name], score: row.mastery.score!, reasons: row.fragility });
          }
        }
      }
      if (!found) throw new ApiError(404, 'DOMAIN_NOT_FOUND', 'Ce domaine n’existe plus dans ta bibliothèque.');
      rows.sort((a, b) => a.score - b.score || a.context.join(' / ').localeCompare(b.context.join(' / '), 'fr') ||
        a.title.localeCompare(b.title, 'fr') || a.notionId.localeCompare(b.notionId));
      return { model: 'mastery-v1' as const, notions: rows.slice(0, 60), total: rows.length };
    },
    /**
     * E14-US01: experience points derived from real activity on notions of the active library, never stored and never
     * granted for opening a page. The rules are returned with the result so the interface shows exactly what counts.
     */
    async xp() {
      const entries = await stores.assessments();
      const titles = new Map<string, string>();
      let read = 0, mastered = 0;
      const readAt: Array<{ at: string; notionId: string }> = [];
      const chapters = new Map<string, string>();
      for (const domain of await stores.domains.list())
        for (const course of await stores.courses.list(domain.id)) {
          const { notions, nodes } = await courseRows(domain.id, course.id, entries);
          for (const node of nodes) if (node.kind === 'chapter') chapters.set(node.id, node.name);
          for (const row of notions) {
            titles.set(row.notionId, row.title);
            if (row.read) read++;
            readAt.push(...row.readAt.map(at => ({ at, notionId: row.notionId })));
            if (row.mastery.state === 'mastered' || row.mastery.state === 'advanced') mastered++;
          }
        }
      // Only real, dated answers to notions still in the library count, as in mastery v1: a simulated exercise earns
      // nothing, and a deleted notion takes its points with it.
      const answers = entries.filter(entry => titles.has(entry.notionId) && entry.mode !== 'simulated' &&
        Number.isFinite(Date.parse(entry.submittedAt)));
      // E14-US04: a beaten boss rewards its chapter once, while the chapter is still in the library.
      // An unreadable victory file loses only the boss rule, never the whole XP view.
      const victories = (await stores.bossVictories?.().catch(() => []) ?? []).filter(victory => chapters.has(victory.chapterId));
      const beatenChapters = new Map<string, BossVictory>();
      for (const victory of victories) if (!beatenChapters.has(victory.chapterId)) beatenChapters.set(victory.chapterId, victory);
      const bosses = [...beatenChapters.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
        .map(victory => ({ chapterId: victory.chapterId, chapter: chapters.get(victory.chapterId)!, courseId: victory.courseId,
          domainId: victory.domainId, at: victory.at, score: victory.score, total: victory.total }));
      const succeeded = (entry: AssessmentEntry) => entry.outcome === 'remembered' || entry.outcome === 'correct' || entry.outcome === 'complete';
      const successes = answers.filter(succeeded).length;
      const rules = [
        { id: 'exercise', label: 'Exercice de révision terminé', points: xpRules.exercise, count: answers.length },
        { id: 'success', label: 'Réponse juste ou rappel « Retenu » (bonus)', points: xpRules.success, count: successes },
        { id: 'read', label: 'Notion marquée comme lue', points: xpRules.read, count: read },
        { id: 'mastered', label: 'Notion à l’état « maîtrisée » ou « avancée » (modèle de maîtrise)', points: xpRules.mastered, count: mastered },
        { id: 'boss', label: 'Boss de chapitre vaincu (une fois par chapitre)', points: xpRules.boss, count: beatenChapters.size },
      ].map(rule => ({ ...rule, xp: rule.points * rule.count }));
      const total = rules.reduce((sum, rule) => sum + rule.xp, 0);
      const recent = [...answers].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.attemptId.localeCompare(a.attemptId)).slice(0, 10).map(entry => ({
        at: entry.submittedAt, notionId: entry.notionId, title: titles.get(entry.notionId)!,
        xp: xpRules.exercise + (succeeded(entry) ? xpRules.success : 0) }));
      // E14-US05: the dated actions for the soft streak, newest first; the browser groups them by local day. Every real
      // answer counts, even to a notion deleted since (a day studied stays studied), and so do the recent "read" markings
      // (an unmarked notion keeps its days). One action per half hour is enough to place every local day, whatever the
      // time zone, so the list stays short without losing a day of a long history.
      const buckets = new Map<number, string>();
      for (const at of [...entries.filter(entry => entry.mode !== 'simulated').map(entry => entry.submittedAt), ...readAt.map(item => item.at)]) {
        const time = Date.parse(at);
        if (Number.isFinite(time)) buckets.set(Math.floor(time / 1_800_000), at);
      }
      const activity = [...buckets.entries()].sort((a, b) => b[0] - a[0]).slice(0, 20_000).map(([, at]) => at);
      // E14-US03: each action of the last 72 hours (any time zone and some clock skew), so the browser counts today's
      // quests in local time. Answers count as for the XP; a "read" marking names its notion so it counts once a day.
      const since = Date.now() - 72 * 3_600_000;
      const lastActions = [
        ...answers.map(entry => ({ at: entry.submittedAt, kind: succeeded(entry) ? 'success' as const : 'answer' as const })),
        ...readAt.map(item => ({ at: item.at, kind: 'read' as const, notionId: item.notionId })),
      ].filter(action => Date.parse(action.at) >= since).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 500);
      return { model: 'xp-v1' as const, total, level: Math.floor(total / xpRules.perLevel) + 1,
        intoLevel: total % xpRules.perLevel, perLevel: xpRules.perLevel, rules, recent, activity, lastActions, bosses };
    },
    /**
     * E14-US10: the whole library as a progress map (domain, course, chapter, notion) in reading order, with each
     * level's mastery summary and the chapters whose boss is beaten. Read-only, derived like the XP; at most
     * `mapNotionLimit` notions are listed (the summaries still count them all).
     */
    async map() {
      const entries = await stores.assessments();
      const beaten = new Set((await stores.bossVictories?.().catch(() => []) ?? []).map(victory => victory.chapterId));
      let listed = 0, total = 0;
      const domains = [];
      for (const domain of await stores.domains.list()) {
        const all: NotionProgress[] = [];
        const courses = [];
        for (const course of await stores.courses.list(domain.id)) {
          const { ordered, notions } = await courseRows(domain.id, course.id, entries);
          all.push(...notions);
          total += notions.length;
          const place = (rows: typeof notions) => rows.flatMap(row => listed < mapNotionLimit ? (listed++, [{
            notionId: row.notionId, sectionId: row.sectionId, title: row.title, state: row.mastery.state, score: row.mastery.score }]) : []);
          // Chapters in reading order (structure tree walk).
          const chapters = ordered.filter(node => node.kind === 'chapter').map(chapter => {
            const rows = notions.filter(row => row.chapterId === chapter.id), summary = summarize(rows);
            return { chapterId: chapter.id, name: chapter.name, summary, validated: chapterValidated(summary), bossBeaten: beaten.has(chapter.id), notions: place(rows) };
          });
          const loose = notions.filter(row => !row.chapterId);
          courses.push({ courseId: course.id, name: course.name, summary: summarize(notions), chapters,
            ...(loose.length ? { looseNotions: place(loose) } : {}) });
        }
        domains.push({ domainId: domain.id, name: domain.name, summary: summarize(all), courses });
      }
      return { model: 'progress-map-v1' as const, domains, notionLimit: mapNotionLimit, truncated: total > listed };
    },
    /** E11-US12/13: every library notion with its observed mastery and course, uncapped (unlike the map). */
    async libraryNotions() {
      const entries = await stores.assessments();
      const rows = [];
      for (const domain of await stores.domains.list())
        for (const course of await stores.courses.list(domain.id))
          for (const row of (await courseRows(domain.id, course.id, entries)).notions)
            rows.push({ domainId: domain.id, courseId: course.id, courseName: course.name, sectionId: row.sectionId, notionId: row.notionId,
              title: row.title, state: row.mastery.state, score: row.mastery.score });
      return rows;
    },
    async domain(domainId: string) {
      if (!uuid.test(domainId)) throw new ApiError(400, 'INVALID_PROGRESS_SCOPE', 'Choisis un domaine de ta bibliothèque.');
      const entries = await stores.assessments();
      const all: NotionProgress[] = [];
      const courses = [];
      for (const course of await stores.courses.list(domainId)) {
        const { notions } = await courseRows(domainId, course.id, entries);
        all.push(...notions);
        courses.push({ courseId: course.id, name: course.name, targetLevel: course.level, summary: summarize(notions) });
      }
      return { model: 'mastery-v1' as const, domainId, summary: summarize(all), courses };
    },
  };
}
