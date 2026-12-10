import { ApiError } from './model.ts';

const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
type CourseScope = { domainId: string; courseId: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new ApiError(
  400,
  'INVALID_QUALIFICATION_SCOPE',
  'Choisis de deux à trois cours distincts à comparer.',
);

export function readComparisonCourses(input: unknown): CourseScope[] {
  if (!isRecord(input) || Object.keys(input).length !== 1 || !Array.isArray(input.courses)
    || input.courses.length < 2 || input.courses.length > 3) throw invalid();

  const ids = new Set<string>();
  return input.courses.map(course => {
    if (!isRecord(course) || Object.keys(course).length !== 2
      || typeof course.domainId !== 'string' || !id.test(course.domainId)
      || typeof course.courseId !== 'string' || !id.test(course.courseId)
      || ids.has(course.courseId)) throw invalid();
    ids.add(course.courseId);
    return { domainId: course.domainId, courseId: course.courseId };
  });
}

type SourceRevision = { analysisRevision: string; preparedVersion: string };
type Comparison = SourceRevision & CourseScope & { sourceId: string; mode: 'mock' | 'model' };
const changed = () => new ApiError(
  409,
  'S3_QUALIFICATION_STALE',
  'La source a changé pendant la comparaison. Relance-la pour obtenir des résultats comparables.',
);
const sameSource = (a: SourceRevision, b: SourceRevision) =>
  a.preparedVersion === b.preparedVersion && a.analysisRevision === b.analysisRevision;

// Each course is evaluated independently in the existing local path. No cross-course ranking or writes.
export async function compareSelectedCourses<T extends Comparison>(
  sourceId: string,
  input: unknown,
  qualify: (sourceId: string, scope: CourseScope, options?: { semantic: false }) => Promise<T>,
  latestRevision: (sourceId: string) => Promise<SourceRevision | undefined>,
) {
  const scopes = readComparisonCourses(input);
  const baseline = await latestRevision(sourceId);
  if (!baseline) throw new ApiError(409, 'S2_CONCEPTS_REQUIRED', 'Détecte d’abord les notions candidates avec S2.');
  // One course after the other, so a local model serving one request at a time is not overrun.
  const run = async (semantic?: false) => {
    const results: T[] = [];
    for (const scope of scopes) {
      const result = await qualify(sourceId, scope, ...(semantic === false ? [{ semantic }] as const : []));
      if (result.sourceId !== sourceId || result.domainId !== scope.domainId
        || result.courseId !== scope.courseId || !sameSource(baseline, result)) throw changed();
      results.push(result);
    }
    return results;
  };
  let results = await run();
  // Courses judged by different methods are not comparable: when the model failed for one, all use the title match.
  const modelFallback = results.some(result => result.mode === 'model') && results.some(result => result.mode === 'mock');
  if (modelFallback) results = await run(false);
  const fresh = await latestRevision(sourceId);
  if (!fresh || !sameSource(baseline, fresh)) throw changed();
  return { mode: results.every(result => result.mode === 'model') ? 'model' as const : 'mock' as const, ...(modelFallback ? { modelFallback: true } : {}),
    sourceId, preparedVersion: baseline.preparedVersion, results };
}
