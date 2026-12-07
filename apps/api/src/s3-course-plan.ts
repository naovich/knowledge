import type { IncomingMessage, ServerResponse } from 'node:http';

import type { CourseStore } from './courses.ts';
import { ApiError } from './model.ts';
import type { SemanticAnalysisStore } from './semantic-analysis.ts';
import {
  makeLoopbackS3LearningPlanTransport,
  makeS3LearningPlanBridge,
  S3LearningPlanBridgeError,
  type PersistedPreparedSourceSnapshot,
  type ValidatedS2MockArtifacts,
} from './s3-learning-plan-bridge.ts';
import type { SourceStore } from './storage.ts';

const route = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-mock$/u;
const bodyLimit = 8 * 1024;

type Dependencies = {
  courses: CourseStore;
  sources: SourceStore;
  semanticAnalysis: SemanticAnalysisStore;
  port?: number;
  timeoutMs?: number;
};

function send(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buffer.length,
    'cache-control': 'no-store',
  });
  res.end(buffer);
}

async function json(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie uniquement la sélection S3 au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > bodyLimit))
    throw new ApiError(413, 'S3_SELECTION_TOO_LARGE', 'La sélection S3 dépasse la taille maximale.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimit) throw new ApiError(413, 'S3_SELECTION_TOO_LARGE', 'La sélection S3 dépasse la taille maximale.');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown; }
  catch { throw new ApiError(400, 'INVALID_S3_SELECTION', 'La sélection S3 n’est pas un JSON valide.'); }
}

function bridgeApiError(error: S3LearningPlanBridgeError): ApiError {
  const errors: Record<S3LearningPlanBridgeError['code'], [number, string, string]> = {
    INVALID_SELECTION: [400, 'INVALID_S3_SELECTION', 'Choisis de une à seize sources distinctes et un niveau cible valide, sans ajouter de contenu.'],
    INVALID_PERSISTED_SOURCE: [422, 'S3_SOURCE_INCOMPATIBLE', 'Une préparation S1 sélectionnée ne fournit plus des blocs et offsets vérifiables. Relance sa préparation.'],
    INVALID_MOCK_ARTIFACT: [422, 'S3_MOCK_ARTIFACT_INVALID', 'Un résultat S2 simulé local n’est plus compatible avec la préparation S1 courante.'],
    SOURCE_UNAVAILABLE: [409, 'S3_SOURCE_UNAVAILABLE', 'Une source sélectionnée n’est plus disponible ou prête. Recharge la liste puis réessaie.'],
    SOURCE_CHANGED: [409, 'S3_SOURCE_CHANGED', 'Une source sélectionnée a changé pendant la préparation. Rien n’a été remplacé ; relance la proposition.'],
    S3_TIMEOUT: [504, 'S3_TIMEOUT', 'Le service S3 mock local n’a pas répondu à temps. La prévisualisation actuelle est conservée.'],
    S3_UNAVAILABLE: [503, 'S3_UNAVAILABLE', 'Le service S3 mock local est indisponible. La prévisualisation déterministe reste disponible.'],
    S3_INVALID_RESPONSE: [502, 'S3_INVALID_RESPONSE', 'Le service S3 mock local a renvoyé une proposition invalide. Aucun résultat n’a été publié.'],
  };
  const [status, code, message] = errors[error.code];
  return new ApiError(status, code, message);
}

export function makeS3CoursePlanHandler(dependencies: Dependencies) {
  const bridge = dependencies.port === undefined ? null : makeS3LearningPlanBridge({
    timeoutMs: dependencies.timeoutMs ?? 30_000,
    transport: makeLoopbackS3LearningPlanTransport({ port: dependencies.port }),
    async loadSource(sourceId): Promise<PersistedPreparedSourceSnapshot | null> {
      try {
        const snapshot = await dependencies.sources.preparedSnapshot(sourceId);
        if (snapshot.source.status !== 'ready') return null;
        return {
          sourceId,
          preparedVersion: snapshot.preparedVersion,
          fullText: snapshot.prepared.fullText ?? '',
          blocks: (snapshot.prepared.blocks ?? []).map(block => ({
            blockId: block.blockId,
            text: block.text,
            fullTextRange: block.fullTextRange!,
          })),
        };
      } catch (error) {
        if (error instanceof ApiError && ['SOURCE_NOT_FOUND', 'SOURCE_UNREADABLE'].includes(error.code)) return null;
        throw error;
      }
    },
    async loadMockSemantic(sourceId, preparedVersion): Promise<ValidatedS2MockArtifacts | null> {
      const before = await dependencies.sources.preparedSnapshot(sourceId);
      if (before.preparedVersion !== preparedVersion) return null;
      const [summary, concepts] = await Promise.all([
        dependencies.semanticAnalysis.readSummary(sourceId),
        dependencies.semanticAnalysis.readConcepts(sourceId),
      ]);
      const after = await dependencies.sources.preparedSnapshot(sourceId);
      if (after.preparedVersion !== preparedVersion || summary.mode !== 'mock' || concepts.mode !== 'mock') return null;
      const summaryValue = summary.summary?.executionMode === 'mock' && summary.summary.status !== 'empty' && summary.summary.text.trim()
        ? { text: summary.summary.text, sourceBlockIds: summary.summary.citations.map(citation => citation.blockId) }
        : undefined;
      const conceptCandidates = concepts.analysis?.executionMode === 'mock' && concepts.analysis.status !== 'empty'
        ? concepts.analysis.candidates.map(candidate => ({
          label: candidate.title,
          ...(candidate.description ? { definition: candidate.description } : {}),
          sourceBlockIds: candidate.citations.map(citation => citation.blockId),
        }))
        : undefined;
      if (!summaryValue && !conceptCandidates?.length) return null;
      return {
        validated: true,
        executionMode: 'mock',
        sourceId,
        preparedVersion,
        ...(summaryValue ? { summary: summaryValue } : {}),
        ...(conceptCandidates?.length ? { conceptCandidates } : {}),
      };
    },
  });

  return async function handleS3CoursePlanRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const match = route.exec(req.url ?? '');
    if (!match) return false;
    const [, domainId, courseId] = match;
    const course = await dependencies.courses.get(domainId!, courseId!);
    if (req.method === 'GET') {
      send(res, 200, {
        enabled: bridge !== null,
        mode: bridge ? 'mock' : 'off',
        disclosure: 'S3 mock — pas une IA',
      });
      return true;
    }
    if (req.method !== 'POST') return false;
    if (!bridge)
      throw new ApiError(503, 'S3_DISABLED', 'S3 est désactivé sur ce serveur. La prévisualisation déterministe reste disponible.');

    const selection = await json(req);
    try {
      const generated = await bridge.generate(selection);
      const currentCourse = await dependencies.courses.get(domainId!, courseId!);
      if (currentCourse.revision !== course.revision)
        throw new ApiError(409, 'S3_COURSE_CHANGED', 'Le cours a changé pendant la préparation. La proposition S3 mock n’a pas remplacé l’aperçu courant.');

      const snapshots = new Map<string, Awaited<ReturnType<SourceStore['preparedSnapshot']>>>();
      for (const { sourceId, preparedVersion } of generated.sourceVersions) {
        const snapshot = await dependencies.sources.preparedSnapshot(sourceId);
        if (snapshot.preparedVersion !== preparedVersion)
          throw new ApiError(409, 'S3_SOURCE_CHANGED', 'Une source sélectionnée a changé pendant la préparation. Rien n’a été remplacé ; relance la proposition.');
        snapshots.set(sourceId, snapshot);
      }
      const refs = (references: Array<{ sourceId: string; blockIds: string[] }>) => references.flatMap(reference => {
        const snapshot = snapshots.get(reference.sourceId)!;
        const sourceName = snapshot.source.kind === 'text' ? snapshot.source.title || 'Texte sans titre' : snapshot.source.filename;
        const blocks = new Map((snapshot.prepared.blocks ?? []).map(block => [block.blockId, block]));
        return reference.blockIds.map(blockId => {
          const block = blocks.get(blockId)!;
          return {
            sourceId: reference.sourceId,
            sourceName,
            blockId,
            preparedVersion: snapshot.preparedVersion,
            ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }),
          };
        });
      });
      send(res, 200, {
        proposal: {
          schemaVersion: 1,
          proposalKind: 's3-mock-preview',
          executionMode: generated.executionMode,
          disclosure: 'S3 mock — pas une IA',
          courseId: currentCourse.id,
          courseRevision: currentCourse.revision,
          targetLevel: generated.result.targetLevel,
          title: generated.result.title,
          sourceIds: generated.sourceVersions.map(source => source.sourceId),
          sourceVersions: generated.sourceVersions,
          modules: generated.result.modules.map(module => ({
            id: module.moduleId,
            title: module.title,
            items: module.blocks.map(block => ({
              id: block.blockId,
              title: block.title,
              description: block.learningObjective,
              provenance: block.provenance.kind,
              refs: block.provenance.kind === 'source' ? refs(block.provenance.references) : [],
            })),
          })),
          warnings: generated.result.warnings,
          unusableSources: generated.result.unusableSources,
        },
      });
      return true;
    } catch (error) {
      if (error instanceof S3LearningPlanBridgeError) throw bridgeApiError(error);
      throw error;
    }
  };
}
