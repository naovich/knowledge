import { useId, useMemo, useState } from 'react';
import type { RevisionRecallSignal as RecallSignal } from './revision-planning-api.ts';

type RecallSignalFilter = 'all' | RecallSignal['kind'];

type PlanningSuggestionWithSignal = {
  notion: { id: string; title: string };
  timing: 'due' | 'upcoming';
  dueOn: string;
  recallSignal?: RecallSignal;
};

type PlanningCourseWithSignals = {
  id: string;
  name: string;
  domainName: string;
  dueSuggestions: readonly PlanningSuggestionWithSignal[];
  upcomingSuggestions: readonly PlanningSuggestionWithSignal[];
};

export type RevisionRecallSignalProps = {
  planning: { courses: readonly PlanningCourseWithSignals[] };
  onPrepare: (courseId: string, notionIds: string[]) => void;
};

const FILTERS: ReadonlyArray<{ value: RecallSignalFilter; label: string }> = [
  { value: 'all', label: 'Tous les signaux' },
  { value: 'recall-loss', label: 'Perte de rappel' },
  { value: 'fragile-recall', label: 'Rappel fragile' },
];

export function RevisionRecallSignal({ planning, onPrepare }: RevisionRecallSignalProps) {
  const headingId = useId();
  const [filter, setFilter] = useState<RecallSignalFilter>('all');

  const coursesWithSignals = useMemo(
    () =>
      planning.courses
        .map(course => ({
          course,
          items: [...course.dueSuggestions, ...course.upcomingSuggestions].filter(
            (item): item is PlanningSuggestionWithSignal & { recallSignal: RecallSignal } =>
              item.recallSignal !== undefined,
          ),
        }))
        .filter(group => group.items.length > 0),
    [planning.courses],
  );

  if (coursesWithSignals.length === 0) return null;

  const filteredGroups = coursesWithSignals
    .map(({ course, items }) => ({
      course,
      items: filter === 'all' ? items : items.filter(item => item.recallSignal.kind === filter),
    }))
    .filter(group => group.items.length > 0);

  return (
    <section className="planning-course" aria-labelledby={headingId}>
      <h3 id={headingId}>Signaux de rappel observés</h3>
      <p>Les deux dernières autoévaluations reliées ont changé. Ce signal n’est ni une mesure de maîtrise ni une prédiction d’oubli.</p>
      <div role="group" aria-label="Filtrer les signaux de rappel">
        {FILTERS.map(option => (
          <button
            key={option.value}
            type="button"
            aria-pressed={filter === option.value}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {filteredGroups.length === 0 ? (
        <p role="status">Aucune notion ne correspond à ce filtre.</p>
      ) : (
        filteredGroups.map(({ course, items }) => (
          <article key={course.id} aria-label={`${course.name} (${course.domainName})`}>
            <h3>
              {course.name} <span>({course.domainName})</span>
            </h3>
            <ul>
              {items.map(item => (
                <li key={item.notion.id}>
                  <strong>{item.notion.title}</strong> — {item.recallSignal.label}{' '}
                  <span>
                    ({item.recallSignal.previousOccurredOn} → {item.recallSignal.latestOccurredOn}
                    {item.recallSignal.sameDay ? ', même jour' : ''})
                  </span>{' '}
                  <span>
                    [{item.timing === 'due' ? 'À réviser' : 'À venir'} : {item.dueOn}]
                  </span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => onPrepare(course.id, items.map(item => item.notion.id))}
            >
              Préparer une révision pour {course.name}
            </button>
          </article>
        ))
      )}
    </section>
  );
}
