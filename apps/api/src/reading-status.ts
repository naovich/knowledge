import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Course, CourseStore } from './courses.ts';
import type { LearningActivityStore, ReadingEvent, ReadingTarget } from './learning-activity.ts';
import type { NotionStore } from './notions.ts';

export type ReadingStatus = {
  target: ReadingTarget;
  course: Pick<Course, 'id' | 'domainId' | 'name' | 'level'>;
  reading: { state: 'not_marked'; event: null } | { state: 'read'; event: ReadingEvent };
  understood: 'not_assessed';
  applied: 'not_assessed';
  mastered: 'not_assessed';
};

type Inputs = {
  courses: Pick<CourseStore, 'get'>;
  notions: Pick<NotionStore, 'get'>;
  activity: Pick<LearningActivityStore, 'findExact'>;
};

export function makeReadingStatus(inputs: Inputs) {
  return async function current(target: ReadingTarget): Promise<ReadingStatus> {
    // The target level is the current course value, not a historically recorded level.
    const { id, domainId, name, level } = await inputs.courses.get(target.domainId, target.courseId);
    if (target.kind === 'notion')
      await inputs.notions.get(target.domainId, target.courseId, target.sectionId, target.notionId);
    const event = await inputs.activity.findExact(target);
    return {
      target, course: { id, domainId, name, level },
      reading: event ? { state: 'read', event } : { state: 'not_marked', event: null },
      understood: 'not_assessed', applied: 'not_assessed', mastered: 'not_assessed',
    };
  };
}

export async function handleReadingStatusRequest(
  req: IncomingMessage, res: ServerResponse, current: ReturnType<typeof makeReadingStatus>,
): Promise<boolean> {
  if (req.method !== 'GET') return false;
  const [, domainId, courseId, sectionId, notionId] =
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)(?:\/sections\/([a-f0-9-]+)\/notions\/([a-f0-9-]+))?\/reading-status$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId) return false;
  const target: ReadingTarget = sectionId && notionId
    ? { kind: 'notion', domainId, courseId, sectionId, notionId }
    : { kind: 'course', domainId, courseId };
  const body = Buffer.from(JSON.stringify({ status: await current(target) }));
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store',
  });
  res.end(body);
  return true;
}
