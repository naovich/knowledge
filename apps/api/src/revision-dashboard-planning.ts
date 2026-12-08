import type { IncomingMessage, ServerResponse } from 'node:http';

import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';
import {
  generateRevisionPlanning,
  type RevisionPlanningNotion,
  type RevisionSuggestion,
} from './revision-planning.ts';
import type { RevisionSessionStore } from './revision-sessions.ts';

type PlanningStores = {
  domains: DomainStore;
  courses: CourseStore;
  structure: CourseStructureStore;
  notions: NotionStore;
};

export type RevisionPlanningCourse = {
  id: string;
  name: string;
  domainName: string;
  dueSuggestions: RevisionSuggestion[];
  upcomingSuggestions: RevisionSuggestion[];
};

export type RevisionDashboardPlanning = {
  referenceDate: string;
  generatedAt: string;
  timeZone: string;
  courses: RevisionPlanningCourse[];
  coverage: {
    includedNotionCount: number;
    excludedWithoutValidCreatedAt: number;
    linkedValidatedAttemptCount: number;
    policy: string;
    notCovered: string[];
  };
};

const validTimeZone = (value: string) => {
  if (!value || value.length > 100 || !value.isWellFormed()) return false;
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: value }).format(); return true; }
  catch { return false; }
};

function civilDate(instant: string | Date, timeZone: string) {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  if (!Number.isFinite(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  const year = part('year'), month = part('month'), day = part('day');
  return year && month && day ? `${year}-${month}-${day}` : undefined;
}

export function makeRevisionDashboardPlanningService(
  stores: PlanningStores,
  sessions: Pick<RevisionSessionStore, 'listPlanningEvidence'>,
  clock: () => Date = () => new Date(),
) {
  return async (timeZone: string): Promise<RevisionDashboardPlanning> => {
    if (!validTimeZone(timeZone))
      throw new ApiError(400, 'INVALID_TIME_ZONE', 'Le fuseau horaire du navigateur n’est pas reconnu.');
    const now = clock();
    const today = civilDate(now, timeZone)!;
    const evidence = await sessions.listPlanningEvidence();
    const courses: RevisionPlanningCourse[] = [];
    let includedNotionCount = 0;
    let excludedWithoutValidCreatedAt = 0;
    let linkedValidatedAttemptCount = 0;

    for (const domain of await stores.domains.list()) {
      for (const course of await stores.courses.list(domain.id)) {
        const notions: RevisionPlanningNotion[] = [];
        for (const section of (await stores.structure.list(domain.id, course.id)).filter(node => node.kind === 'section')) {
          for (const notion of await stores.notions.list(domain.id, course.id, section.id)) {
            const introducedOn = civilDate(notion.createdAt, timeZone);
            if (!introducedOn || introducedOn > today) { excludedWithoutValidCreatedAt++; continue; }
            const activities = evidence
              .filter(item => item.courseId === course.id && item.notionId === notion.id)
              .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
              .flatMap(item => {
                const occurredOn = civilDate(item.occurredAt, timeZone);
                return occurredOn && occurredOn >= introducedOn && occurredOn <= today
                  ? [{ kind: 'validated-attempt' as const, occurredOn, outcome: item.outcome }]
                  : [];
              });
            linkedValidatedAttemptCount += activities.length;
            notions.push({ id: notion.id, title: notion.title.trim() || notion.name, introducedOn, activities });
          }
        }
        if (!notions.length) continue;
        includedNotionCount += notions.length;
        const plan = generateRevisionPlanning({ notions }, { today, now: now.toISOString() });
        courses.push({
          id: course.id, name: course.name, domainName: domain.name,
          dueSuggestions: plan.dueSuggestions,
          upcomingSuggestions: plan.upcomingSuggestions,
        });
      }
    }
    courses.sort((left, right) => left.name.localeCompare(right.name, 'fr'));
    return {
      referenceDate: today,
      generatedAt: now.toISOString(),
      timeZone,
      courses,
      coverage: {
        includedNotionCount,
        excludedWithoutValidCreatedAt,
        linkedValidatedAttemptCount,
        policy: 'Dates civiles du fuseau utilisateur ; première révision à la création, puis espacement après une flashcard autoévaluée reliée sans ambiguïté. Répéter une notion le même jour ne rend pas l’intervalle plus long.',
        notCovered: [
          'Aucun score ni niveau de maîtrise n’est calculé.',
          'Ouvrir le planning, sélectionner des notions ou afficher le récapitulatif ne crée pas de session et ne démarre aucune question.',
          'Les activités sans résultat explicite et les tentatives non reliées sans ambiguïté sont ignorées.',
        ],
      },
    };
  };
}

export function makeRevisionDashboardPlanningHandler(
  planning: ReturnType<typeof makeRevisionDashboardPlanningService>,
) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    let url: URL;
    try { url = new URL(req.url ?? '', 'http://knowledge.local'); }
    catch { return false; }
    if (req.method !== 'GET' || url.pathname !== '/api/revision/planning') return false;
    if ([...url.searchParams.keys()].some(key => key !== 'timeZone'))
      throw new ApiError(400, 'INVALID_PLANNING_QUERY', 'Seul le fuseau horaire peut être précisé.');
    const timeZone = url.searchParams.get('timeZone');
    if (!timeZone) throw new ApiError(400, 'TIME_ZONE_REQUIRED', 'Le fuseau horaire du navigateur est nécessaire.');
    const body = Buffer.from(JSON.stringify(await planning(timeZone)));
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': body.length,
      'cache-control': 'no-store',
    });
    res.end(body);
    return true;
  };
}
