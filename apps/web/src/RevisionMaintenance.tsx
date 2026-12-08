import { useId, useMemo, useState } from 'react';

import type { RevisionPlanningDashboard } from './revision-planning-api.ts';
import { buildMaintenancePlan } from './revision-maintenance.ts';

export type RevisionMaintenanceProps = {
  planning: RevisionPlanningDashboard;
  onPrepare: (selection: { courseId: string; notionIds: string[] }) => boolean;
};

const OUTCOME_LABEL = { missed: 'manquée', hesitated: 'avec hésitation', remembered: 'rappelée' } as const;

function formatCivilFr(isoDate: string): string {
  const parts = isoDate.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : isoDate;
}

export function RevisionMaintenance({ planning, onPrepare }: RevisionMaintenanceProps) {
  const headingId = useId();
  const selectId = useId();
  const [courseId, setCourseId] = useState('');
  const [recap, setRecap] = useState(false);
  const result = useMemo(() => buildMaintenancePlan(planning, courseId), [planning, courseId]);
  if (planning.courses.length === 0) return <p className="revision-muted">Aucune notion disponible avec une date de création exploitable.</p>;
  const items = result?.ok ? result.plan.items : [];
  return (
    <section className="planning-course" aria-labelledby={headingId}>
      <header>
        <h3 id={headingId}>Entretien long terme</h3>
        <p>Choisis un seul cours pour préparer jusqu’à 5 notions dues ou prévues sur les 7 prochains jours civils.</p>
        <p className="revision-muted">Périmètre : données du planning uniquement, sans score de maîtrise ni suggestion externe (S3).</p>
      </header>
      <div className="revision-actions">
        <div>
          <label htmlFor={selectId}>Cours</label>
          <select id={selectId} value={courseId} onChange={(event) => { setCourseId(event.target.value); setRecap(false); }}>
            <option value="">Choisir un cours…</option>
            {planning.courses.map((course) => <option key={course.id} value={course.id}>{course.name} ({course.domainName})</option>)}
          </select>
        </div>
        {courseId && <button type="button" className="secondary" onClick={() => { setCourseId(''); setRecap(false); }}>Effacer</button>}
      </div>
      {result && !result.ok && <div className="notice notice-error" role="alert"><p>{result.message}</p></div>}
      {result?.ok && items.length === 0 && <p className="revision-muted">Aucune notion de {result.plan.course.name} ({result.plan.course.domainName}) n’est due ou prévue d’ici le {formatCivilFr(result.plan.windowEnd)}.</p>}
      {result?.ok && items.length > 0 && (
        <div>
          <p><strong>{result.plan.course.name}</strong> ({result.plan.course.domainName}) — du <time dateTime={result.plan.referenceDate}>{formatCivilFr(result.plan.referenceDate)}</time> au <time dateTime={result.plan.windowEnd}>{formatCivilFr(result.plan.windowEnd)}</time> · {items.length} notion(s) proposée(s) (5 maximum).</p>
          <ol>
            {items.map((item) => (
              <li key={item.notion.id}>
                <strong>{item.notion.title}</strong> — {item.dueOn < result.plan.referenceDate ? 'en retard' : item.dueOn === result.plan.referenceDate ? 'due aujourd’hui' : 'à venir'} (<time dateTime={item.dueOn}>{formatCivilFr(item.dueOn)}</time>) · {item.reason.label}
                {item.result && <> · dernier essai : {OUTCOME_LABEL[item.result.outcome]} le <time dateTime={item.result.occurredOn}>{formatCivilFr(item.result.occurredOn)}</time></>}
                {' · '}Prochaine étape : {item.nextAction.label}
              </li>
            ))}
          </ol>
          <div className="revision-actions">
            <button type="button" className="primary" onClick={() => setRecap(onPrepare({ courseId: result.plan.course.id, notionIds: items.map((item) => item.notion.id) }))}>Transférer vers la révision</button>
          </div>
          {recap && <p className="notice" role="status">Récapitulatif passif : {items.length} notion(s) de {result.plan.course.name} transférée(s) ({items.map((item) => item.notion.title).join(', ')}). Aucune question lancée automatiquement.</p>}
        </div>
      )}
    </section>
  );
}
