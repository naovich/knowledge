export type RevisionRecallSignalKind = 'recall-loss' | 'fragile-recall';

export type RevisionRecallSignal = {
  kind: RevisionRecallSignalKind;
  previousOutcome: 'remembered';
  latestOutcome: 'missed' | 'hesitated';
  previousOccurredOn: string;
  latestOccurredOn: string;
  sameDay: boolean;
  label: string;
};

export type PlanningReason = {
  kind: 'new-notion' | 'reminder-needed' | 'spaced-after-validated-attempt' | 'manual-postponement';
  label: string;
};

export type PlanningSuggestion = {
  kind: 'revision-suggestion';
  notion: { id: string; title: string };
  timing: 'due' | 'upcoming';
  priority: 'high' | 'normal';
  dueOn: string;
  reason: PlanningReason;
  result?: {
    kind: 'validated-attempt-result';
    occurredOn: string;
    outcome: 'remembered' | 'hesitated' | 'missed';
  };
  recallSignal?: RevisionRecallSignal;
  postponement?: {nextDueOn:string;version:string};
  nextAction: { kind: 'open-review'; label: string };
};

export type PlanningCourse = {
  id: string;
  name: string;
  domainName: string;
  dueSuggestions: PlanningSuggestion[];
  upcomingSuggestions: PlanningSuggestion[];
};

export type RevisionPlanningDashboard = {
  referenceDate: string;
  generatedAt: string;
  timeZone: string;
  courses: PlanningCourse[];
  coverage: {
    includedNotionCount: number;
    excludedWithoutValidCreatedAt: number;
    linkedValidatedAttemptCount: number;
    policy: string;
    notCovered: string[];
  };
};

export async function loadRevisionPlanning(signal: AbortSignal): Promise<RevisionPlanningDashboard> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let response: Response;
  try {
    response = await fetch('/api/revision/planning?timeZone=' + encodeURIComponent(timeZone), {
      signal, credentials: 'same-origin', headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error('Impossible de charger le planning de révision. Réessaie.', { cause: error });
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const apiError = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as { error?: { message?: unknown } }).error : undefined;
    throw new Error(typeof apiError?.message === 'string' ? apiError.message : 'Le planning de révision est indisponible.');
  }
  return payload as RevisionPlanningDashboard;
}

export async function postponeRevision(courseId:string,notionId:string,choice:NonNullable<PlanningSuggestion['postponement']>,timeZone:string,signal:AbortSignal){
  const response=await fetch('/api/revision/postponements',{method:'POST',signal,credentials:'same-origin',
    headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({courseId,notionId,timeZone,...choice})});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(typeof result?.error?.message==='string'?result.error.message:'Impossible de confirmer le report. Vérifie le planning.');
  const saved=result?.postponement;
  if(saved?.courseId!==courseId||saved?.notionId!==notionId||saved?.dueOn!==choice.nextDueOn)
    throw new Error('Impossible de vérifier le report. Relis le planning.');
  return saved as {courseId:string;notionId:string;dueOn:string};
}
