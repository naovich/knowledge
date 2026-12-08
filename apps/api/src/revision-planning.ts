export type CivilDate = string;

export type RevisionPlanningClock = {
  today: CivilDate;
  now: string;
};

export type ValidatedRevisionOutcome = 'remembered' | 'hesitated' | 'missed';

export type RevisionPlanningActivity =
  | { kind: 'validated-attempt'; occurredOn: CivilDate; outcome: ValidatedRevisionOutcome }
  | { kind: 'session-completed'; occurredOn: CivilDate }
  | { kind: 'card-revealed'; occurredOn: CivilDate }
  | { kind: 'session-paused'; occurredOn: CivilDate };

export type RevisionReminderNeed = {
  dueOn: CivilDate;
  reason: string;
};

export type RevisionPlanningNotion = {
  id: string;
  title: string;
  introducedOn: CivilDate;
  reminderNeed?: RevisionReminderNeed;
  activities: readonly RevisionPlanningActivity[];
};

export type UserInitiatedReviewRequest = {
  requestedOn: CivilDate;
  notionIds: readonly string[];
};

export type RevisionPlanningInput = {
  notions: readonly RevisionPlanningNotion[];
  userInitiatedReview?: UserInitiatedReviewRequest;
};

export type RevisionReason =
  | { kind: 'new-notion'; label: string }
  | { kind: 'reminder-needed'; label: string }
  | { kind: 'manual-postponement'; label: string }
  | { kind: 'spaced-after-validated-attempt'; label: string };

export type RevisionResult = {
  kind: 'validated-attempt-result';
  occurredOn: CivilDate;
  outcome: ValidatedRevisionOutcome;
};

export type RevisionRecallSignalKind = 'recall-loss' | 'fragile-recall';

export type RevisionRecallSignal = {
  kind: RevisionRecallSignalKind;
  previousOutcome: 'remembered';
  latestOutcome: 'missed' | 'hesitated';
  previousOccurredOn: CivilDate;
  latestOccurredOn: CivilDate;
  sameDay: boolean;
  label: string;
};

export function deriveRecallSignal(
  activities: readonly RevisionPlanningActivity[],
): RevisionRecallSignal | undefined {
  let latest: Extract<RevisionPlanningActivity, { kind: 'validated-attempt' }> | undefined;
  let previous: Extract<RevisionPlanningActivity, { kind: 'validated-attempt' }> | undefined;

  for (let index = activities.length - 1; index >= 0; index--) {
    const activity = activities[index];
    if (activity?.kind !== 'validated-attempt') continue;
    if (!latest) {
      latest = activity;
    } else {
      previous = activity;
      break;
    }
  }

  if (!previous || !latest || previous.occurredOn > latest.occurredOn) return undefined;
  if (previous.outcome !== 'remembered') return undefined;
  if (latest.outcome !== 'missed' && latest.outcome !== 'hesitated') return undefined;

  const sameDay = previous.occurredOn === latest.occurredOn;
  return {
    kind: latest.outcome === 'missed' ? 'recall-loss' : 'fragile-recall',
    previousOutcome: 'remembered',
    latestOutcome: latest.outcome,
    previousOccurredOn: previous.occurredOn,
    latestOccurredOn: latest.occurredOn,
    sameDay,
    label:
      latest.outcome === 'missed'
        ? 'Non rappelée au dernier essai, après une réponse rappelée.'
        : 'Rappel avec hésitation au dernier essai, après une réponse rappelée.',
  };
}

export type RevisionSuggestion = {
  kind: 'revision-suggestion';
  notion: { id: string; title: string };
  timing: 'due' | 'upcoming';
  priority: 'high' | 'normal';
  dueOn: CivilDate;
  reason: RevisionReason;
  result?: RevisionResult;
  recallSignal?: RevisionRecallSignal;
  postponement?: {nextDueOn:string;version:string};
  nextAction: { kind: 'open-review'; label: string };
};

export type UserInitiatedReview = {
  kind: 'user-initiated-review';
  requestedOn: CivilDate;
  notions: readonly { id: string; title: string }[];
  nextAction: { kind: 'prepare-review'; label: string };
};

export type RevisionPlanning = {
  referenceDate: CivilDate;
  generatedAt: string;
  userInitiatedReview?: UserInitiatedReview;
  dueSuggestions: RevisionSuggestion[];
  upcomingSuggestions: RevisionSuggestion[];
};

const rememberedIntervalsInDays = [1, 3, 7, 14, 30] as const;
const civilDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function invalid(message: string): never {
  throw new RangeError(`Planning de révision invalide : ${message}`);
}

function assertText(value: string, field: string) {
  if (typeof value !== 'string' || value.trim().length === 0 || !value.isWellFormed())
    invalid(`${field} doit être un texte non vide.`);
}

function civilDateParts(value: CivilDate, field: string) {
  if (typeof value !== 'string') invalid(`${field} doit être une date civile YYYY-MM-DD.`);
  const match = civilDatePattern.exec(value);
  if (!match) invalid(`${field} doit être une date civile YYYY-MM-DD.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31)
    invalid(`${field} n'est pas une date civile valide.`);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    invalid(`${field} n'est pas une date civile valide.`);
  return { year, month, day };
}

function civilDateNumber(value: CivilDate, field: string) {
  const { year, month, day } = civilDateParts(value, field);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getTime();
}

function addCivilDays(value: CivilDate, days: number) {
  const { year, month, day } = civilDateParts(value, 'date de départ');
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day + days);
  if (date.getUTCFullYear() > 9999) invalid("la prochaine échéance dépasse l'intervalle de dates pris en charge.");
  const outputYear = String(date.getUTCFullYear()).padStart(4, '0');
  const outputMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
  const outputDay = String(date.getUTCDate()).padStart(2, '0');
  return `${outputYear}-${outputMonth}-${outputDay}`;
}

function assertClock(clock: RevisionPlanningClock) {
  civilDateNumber(clock.today, "date de référence de l'horloge");
  if (typeof clock.now !== 'string' || !instantPattern.test(clock.now) || !Number.isFinite(Date.parse(clock.now)))
    invalid("l'instant de l'horloge doit être un instant UTC ISO 8601 explicite.");
  civilDateParts(clock.now.slice(0, 10), "date UTC de l'instant");
  const canonical = clock.now.length === 20 ? clock.now.replace(/Z$/, '.000Z') : clock.now;
  if (new Date(clock.now).toISOString() !== canonical)
    invalid("l'instant de l'horloge doit être un instant UTC ISO 8601 explicite.");
}

function validateActivities(notion: RevisionPlanningNotion, introducedNumber: number, todayNumber: number) {
  let previous = -Infinity;
  for (const activity of notion.activities) {
    if (!['validated-attempt', 'session-completed', 'card-revealed', 'session-paused'].includes(activity.kind))
      invalid(`le type d'activité de ${notion.id} est inconnu.`);
    const occurred = civilDateNumber(activity.occurredOn, `date d'activité de ${notion.id}`);
    if (occurred < previous) invalid(`les activités de ${notion.id} doivent être chronologiques.`);
    if (occurred < introducedNumber) invalid(`une activité de ${notion.id} ne peut pas précéder son introduction.`);
    if (occurred > todayNumber) invalid(`une activité de ${notion.id} ne peut pas être future.`);
    previous = occurred;
    if (activity.kind === 'validated-attempt' && activity.outcome !== 'remembered' && activity.outcome !== 'hesitated' && activity.outcome !== 'missed')
      invalid(`le résultat de tentative de ${notion.id} est inconnu.`);
  }
}

function latestValidatedAttempt(activities: readonly RevisionPlanningActivity[]) {
  for (let index = activities.length - 1; index >= 0; index--) {
    const activity = activities[index];
    if (activity?.kind === 'validated-attempt') return activity;
  }
  return undefined;
}

function rememberedStreak(activities: readonly RevisionPlanningActivity[]) {
  let count = 0, lastCountedDay: CivilDate | undefined;
  for (let index = activities.length - 1; index >= 0; index--) {
    const activity = activities[index];
    if (activity?.kind !== 'validated-attempt') continue;
    if (activity.outcome !== 'remembered') break;
    if (activity.occurredOn === lastCountedDay) continue;
    lastCountedDay = activity.occurredOn;
    count++;
  }
  return count;
}

function needsSoonerRecall(result: RevisionResult | undefined) {
  return result?.outcome === 'missed' || result?.outcome === 'hesitated';
}

function schedule(notion: RevisionPlanningNotion) {
  const attempt = latestValidatedAttempt(notion.activities);
  if (attempt) {
    const streak = rememberedStreak(notion.activities);
    const interval = attempt.outcome !== 'remembered'
      ? 1
      : rememberedIntervalsInDays[Math.min(Math.max(streak - 1, 0), rememberedIntervalsInDays.length - 1)]!;
    const spacedDueOn = addCivilDays(attempt.occurredOn, interval);
    const reminder = notion.reminderNeed;
    if (reminder && reminder.dueOn > attempt.occurredOn && reminder.dueOn < spacedDueOn) {
      return {
        dueOn: reminder.dueOn,
        reason: { kind: 'reminder-needed', label: reminder.reason } as const,
        result: { kind: 'validated-attempt-result', occurredOn: attempt.occurredOn, outcome: attempt.outcome } as const,
      };
    }
    return {
      dueOn: spacedDueOn,
      reason: {
        kind: 'spaced-after-validated-attempt',
        label: attempt.outcome === 'missed'
          ? 'Rappel rapproché après une tentative validée non rappelée.'
          : attempt.outcome === 'hesitated'
            ? 'Rappel dès le lendemain après une réponse avec hésitation.'
            : `Rappel espacé ${interval} jour${interval > 1 ? 's' : ''} après une tentative validée rappelée.`,
      } as const,
      result: { kind: 'validated-attempt-result', occurredOn: attempt.occurredOn, outcome: attempt.outcome } as const,
    };
  }
  if (notion.reminderNeed)
    return { dueOn: notion.reminderNeed.dueOn, reason: { kind: 'reminder-needed', label: notion.reminderNeed.reason } as const };
  return {
    dueOn: notion.introducedOn,
    reason: { kind: 'new-notion', label: 'Première révision de cette nouvelle notion.' } as const,
  };
}

/**
 * Politique courte : une nouvelle notion est proposée à sa date d'introduction, un besoin de rappel
 * explicite fixe sa date, puis seule une tentative validée espace le rappel (1, 3, 7, 14 puis 30
 * jours après des rappels réussis sur des jours distincts, 1 jour après un oubli). Terminer ou mettre en pause une
 * session, ou retourner une carte, ne constitue ni un résultat ni une preuve de maîtrise. Ouvrir le
 * planning ne démarre donc aucune question : il ne fait que proposer l'action de préparer/ouvrir une
 * révision. Tous les calculs utilisent la date civile et l'horloge fournies par l'appelant.
 */
export function generateRevisionPlanning(
  input: RevisionPlanningInput,
  clock: RevisionPlanningClock,
): RevisionPlanning {
  assertClock(clock);
  if (!input || !Array.isArray(input.notions)) invalid('une liste de notions est nécessaire.');
  const todayNumber = civilDateNumber(clock.today, 'date de référence');
  const knownIds = new Set<string>();

  for (const notion of input.notions) {
    assertText(notion.id, 'identifiant de notion');
    assertText(notion.title, `titre de ${notion.id}`);
    if (knownIds.has(notion.id)) invalid(`la notion ${notion.id} est dupliquée.`);
    knownIds.add(notion.id);
    const introduced = civilDateNumber(notion.introducedOn, `date d'introduction de ${notion.id}`);
    if (introduced > todayNumber) invalid(`la notion ${notion.id} ne peut pas être introduite dans le futur.`);
    if (!Array.isArray(notion.activities)) invalid(`les activités de ${notion.id} doivent être une liste.`);
    validateActivities(notion, introduced, todayNumber);
    if (notion.reminderNeed) {
      const reminder = civilDateNumber(notion.reminderNeed.dueOn, `date de rappel de ${notion.id}`);
      if (reminder < introduced) invalid(`le rappel de ${notion.id} ne peut pas précéder son introduction.`);
      assertText(notion.reminderNeed.reason, `raison de rappel de ${notion.id}`);
    }
  }

  const suggestions = input.notions.map<RevisionSuggestion>(notion => {
    const planned = schedule(notion);
    const recallSignal = deriveRecallSignal(notion.activities);
    const timing = planned.dueOn <= clock.today ? 'due' : 'upcoming';
    return {
      kind: 'revision-suggestion',
      notion: { id: notion.id, title: notion.title },
      timing,
      priority: timing === 'due' || needsSoonerRecall(planned.result) ? 'high' : 'normal',
      dueOn: planned.dueOn,
      reason: planned.reason,
      ...(planned.result ? { result: planned.result } : {}),
      ...(recallSignal ? { recallSignal } : {}),
      nextAction: { kind: 'open-review', label: 'Ouvrir la révision' },
    };
  });
  const urgency = (item: RevisionSuggestion) => item.result?.outcome === 'missed' ? 0 : item.result?.outcome === 'hesitated' ? 1 : 2;
  suggestions.sort((left, right) => left.dueOn.localeCompare(right.dueOn) || urgency(left) - urgency(right) || left.notion.id.localeCompare(right.notion.id));

  let userInitiatedReview: UserInitiatedReview | undefined;
  if (input.userInitiatedReview) {
    civilDateNumber(input.userInitiatedReview.requestedOn, "date de la demande à l'initiative de l'utilisateur");
    if (input.userInitiatedReview.requestedOn > clock.today)
      invalid("une demande à l'initiative de l'utilisateur ne peut pas être future.");
    if (!Array.isArray(input.userInitiatedReview.notionIds) || input.userInitiatedReview.notionIds.length === 0)
      invalid("une demande à l'initiative de l'utilisateur doit cibler au moins une notion.");
    if (new Set(input.userInitiatedReview.notionIds).size !== input.userInitiatedReview.notionIds.length)
      invalid("une demande à l'initiative de l'utilisateur contient une notion dupliquée.");
    const notions = input.userInitiatedReview.notionIds.map(id => {
      const notion = input.notions.find(candidate => candidate.id === id);
      if (!notion) invalid(`la demande à l'initiative de l'utilisateur cible la notion inconnue ${id}.`);
      if (notion.introducedOn > input.userInitiatedReview!.requestedOn)
        invalid(`la demande à l'initiative de l'utilisateur précède l'introduction de ${id}.`);
      return { id: notion.id, title: notion.title };
    });
    userInitiatedReview = {
      kind: 'user-initiated-review',
      requestedOn: input.userInitiatedReview.requestedOn,
      notions,
      nextAction: { kind: 'prepare-review', label: 'Préparer la révision' },
    };
  }

  return {
    referenceDate: clock.today,
    generatedAt: clock.now,
    ...(userInitiatedReview ? { userInitiatedReview } : {}),
    dueSuggestions: suggestions.filter(suggestion => suggestion.timing === 'due'),
    upcomingSuggestions: suggestions.filter(suggestion => suggestion.timing === 'upcoming'),
  };
}
