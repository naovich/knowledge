import type { PlanningSuggestion, RevisionPlanningDashboard } from './revision-planning-api.ts';

const MS_PER_DAY = 86_400_000;
const MAX_ITEMS = 5;
const WINDOW_DAYS = 7;
const OUTCOME_RANK = { missed: 0, hesitated: 1, remembered: 3 } as const;

function parseCivilDay(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const dt = new Date(utc);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return Math.floor(utc / MS_PER_DAY);
}

function formatEpochDay(epochDay: number): string {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);
}

function evidenceRank(item: PlanningSuggestion): number {
  if (item.result) return OUTCOME_RANK[item.result.outcome];
  return item.reason.kind === 'reminder-needed' ? 1 : 2;
}

export function buildMaintenancePlan(planning: RevisionPlanningDashboard, courseId: string) {
  if (!courseId) return null;
  const refDay = parseCivilDay(planning.referenceDate);
  if (refDay === null) return { ok: false as const, message: 'Date de référence du planning invalide.' };
  const course = planning.courses.find((entry) => entry.id === courseId);
  if (!course) return { ok: false as const, message: 'Cours introuvable dans le planning.' };
  const seen = new Set<string>();
  const candidates: Array<{ item: PlanningSuggestion; dueDay: number }> = [];
  for (const item of [...(course.dueSuggestions ?? []), ...(course.upcomingSuggestions ?? [])]) {
    if (seen.has(item.notion.id)) continue;
    const dueDay = parseCivilDay(item.dueOn);
    if (dueDay === null || dueDay > refDay + WINDOW_DAYS) continue;
    seen.add(item.notion.id);
    candidates.push({ item, dueDay });
  }
  candidates.sort((a, b) => {
    if (a.dueDay !== b.dueDay) return a.dueDay - b.dueDay;
    if (a.item.priority !== b.item.priority) return a.item.priority === 'high' ? -1 : 1;
    const evDiff = evidenceRank(a.item) - evidenceRank(b.item);
    if (evDiff !== 0) return evDiff;
    const aOcc = a.item.result ? parseCivilDay(a.item.result.occurredOn) : null;
    const bOcc = b.item.result ? parseCivilDay(b.item.result.occurredOn) : null;
    if (aOcc !== null && bOcc !== null && aOcc !== bOcc) return aOcc - bOcc;
    return a.item.notion.title.localeCompare(b.item.notion.title, 'fr') || a.item.notion.id.localeCompare(b.item.notion.id);
  });
  return {
    ok: true as const,
    plan: { course, referenceDate: planning.referenceDate, windowEnd: formatEpochDay(refDay + WINDOW_DAYS), items: candidates.slice(0, MAX_ITEMS).map((entry) => entry.item) },
  };
}
