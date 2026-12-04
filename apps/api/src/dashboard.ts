import type { IncomingMessage, ServerResponse } from 'node:http';

import type { LearningActivityStore, ReadingEvent, ReadingTarget } from './learning-activity.ts';
import { ApiError } from './model.ts';
import type { WorkspaceStore } from './workspace.ts';

type RecentCourse = {
  domainId: string;
  courseId: string;
  name: string;
  lastReadAt: string;
  lastReadTarget: ReadingTarget;
};

type DashboardInputs = {
  workspace: Pick<WorkspaceStore, 'read'>;
  activity: Pick<LearningActivityStore, 'list'>;
  courseName: (domainId: string, courseId: string) => Promise<string>;
  assertNotion: (target: Extract<ReadingTarget, {kind: 'notion'}>) => Promise<unknown>;
};

const unavailable = (message: string) => ({ status: 'unavailable' as const, message });

export function makeDashboard(inputs: DashboardInputs) {
  async function recent(events: ReadingEvent[]): Promise<RecentCourse[]> {
    const courses: RecentCourse[] = [];
    const visited = new Set<string>();
    for (const event of events) {
      const t = event.target;
      const key = t.domainId + ':' + t.courseId;
      if (visited.has(key)) continue;
      try {
        // Expose an actionable deep link only if its full reading context still exists.
        if (t.kind === 'notion') await inputs.assertNotion(t);
        const name = await inputs.courseName(t.domainId, t.courseId);
        courses.push({ domainId: t.domainId, courseId: t.courseId, name,
          lastReadAt: event.occurredAt, lastReadTarget: t });
        visited.add(key);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
        // A historical mark can remain valid evidence of a past reading but no longer
        // designate readable content. An older valid mark for this course may still exist.
        continue;
      }
      if (courses.length === 5) break;
    }
    return courses;
  }

  return async function readDashboard() {
    // All values come from first-party pilot state; reading a dashboard does not record activity.
    const [context, events] = await Promise.all([inputs.workspace.read(), inputs.activity.list(100)]);
    const recentCourses = await recent(events);
    const readingEmptyState = recentCourses.length ? null : context.suggestion.kind === 'create_domain'
      ? { action: 'create_domain' as const, message: 'Crée un domaine, puis un cours pour commencer à lire.' }
      : { action: 'open_library' as const, message: 'Ouvre un cours depuis la bibliothèque et marque une lecture pour la retrouver ici.' };
    return {
      ...context,
      recentCourses,
      readingEmptyState,
      availability: {
        reviews: unavailable('Aucune donnée de révision n’est disponible dans ce pilote.'),
        fragilities: unavailable('Aucune fragilité n’est calculée dans ce pilote.'),
        progression: unavailable('Les lectures déclarées ne mesurent pas la progression.'),
      },
    };
  };
}

export async function handleDashboardRequest(
  req: IncomingMessage, res: ServerResponse, dashboard: ReturnType<typeof makeDashboard>,
): Promise<boolean> {
  if (req.method !== 'GET' || req.url !== '/api/dashboard') return false;
  const body = Buffer.from(JSON.stringify(await dashboard()));
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store',
  });
  res.end(body);
  return true;
}
