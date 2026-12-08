import {
  learningPlanContractVersion,
  topicLearningPlanContractVersion,
  type TopicLearningPlanRequestV2,
  type TopicLearningPlanResultV2,
  learningPlanLimitsV1,
  type LearningPlanGeneratorV1,
  type LearningPlanRequestV1,
  type LearningPlanResultV1,
  type LearningPlanTargetLevel,
  type LearningPlanWarningV1,
} from '@knowledge/s3-learning-plan-contract';

const levelNames: Record<LearningPlanTargetLevel, string> = {
  beginner: 'beginner',
  intermediate: 'intermediate',
  advanced: 'advanced',
  expert: 'expert',
};

function limited(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  let prefix = value.slice(0, maximum - 1);
  if (!prefix.isWellFormed()) prefix = prefix.slice(0, -1);
  return prefix.trimEnd() + '…';
}

const generatedWithoutSource = { kind: 'generated' as const, disclosure: 'generated_without_source' as const };

/**
 * Topic-only requests carry no source, so every block is declared
 * generated_without_source. The text is a fixed scaffold that only echoes the
 * caller's topic, objective and level; it asserts no subject knowledge.
 */
export function topicOnlyMockPlan(request: TopicLearningPlanRequestV2): TopicLearningPlanResultV2 {
  const level = levelNames[request.targetLevel];
  const topic = request.topic;
  const objective = ` Stated objective: ${request.objective}`;
  const steps = [
    ['Orient', `identify what the learner already knows about "${topic}" and agree on vocabulary.`],
    ['Explore', `break "${topic}" into a few sub-questions suited to the ${level} level.`],
    ['Practise', `apply the sub-questions to one worked exercise chosen by the learner.`],
    ['Review', `check progress against the stated objective and decide what to revisit.`],
  ] as const;
  return {
    contractVersion: topicLearningPlanContractVersion,
    kind: 'learning_plan',
    targetLevel: request.targetLevel,
    title: limited(`Mock ${level} learning plan: ${topic}`, learningPlanLimitsV1.title),
    modules: [{
      moduleId: 'mock-topic-module-1',
      title: limited(`Mock ${level} path for ${topic}`, learningPlanLimitsV1.title),
      blocks: steps.map(([step, action], index) => ({
        blockId: `mock-topic-block-${index + 1}`,
        title: limited(`Mock step ${index + 1} — ${step}`, learningPlanLimitsV1.title),
        learningObjective: limited(
          `At ${level} level, ${action}${objective} Deterministic mock scaffold without source, not generated teaching content.`,
          learningPlanLimitsV1.objective,
        ),
        provenance: generatedWithoutSource,
      })),
    }],
    warnings: [],
    unusableSources: [],
  };
}

/**
 * Deterministic local fixture only. It is not an AI implementation and makes no
 * production-quality claim. It performs no I/O and cites only IDs in its input.
 */
export class DeterministicMockLearningPlanGenerator implements LearningPlanGeneratorV1 {
  async generate(request: LearningPlanRequestV1): Promise<LearningPlanResultV1> {
    const level = levelNames[request.targetLevel];
    const usableSources = request.sources.filter(source => source.blocks.length > 0);
    const unusableSources = request.sources
      .filter(source => source.blocks.length === 0)
      .map(source => ({
        sourceId: source.sourceId,
        reason: 'NO_BLOCKS' as const,
        message: 'The mock could not use this source because it contains no prepared blocks.',
      }));
    const warnings: LearningPlanWarningV1[] = unusableSources.map(source => ({
      code: 'SOURCE_UNUSABLE',
      sourceId: source.sourceId,
      message: 'The source has no prepared blocks and was not used by the mock plan.',
    }));

    const sourcedBlocks = usableSources.map((source, index) => {
      const referencedBlocks = source.blocks.slice(0, learningPlanLimitsV1.blockIdsPerReference);
      if (referencedBlocks.length < source.blocks.length) warnings.push({
        code: 'SOURCE_PARTIAL',
        sourceId: source.sourceId,
        message: `The mock cites only the first ${learningPlanLimitsV1.blockIdsPerReference} prepared blocks from this source.`,
      });
      return {
        blockId: `mock-block-${index + 1}`,
        title: limited(`Mock study of ${source.sourceId} at ${level} level`, learningPlanLimitsV1.title),
        learningObjective: limited(
          `At ${level} level, inspect the prepared evidence from source ${source.sourceId}. This is deterministic mock output, not generated teaching content.`,
          learningPlanLimitsV1.objective,
        ),
        provenance: {
          kind: 'source' as const,
          references: [{
            sourceId: source.sourceId,
            blockIds: referencedBlocks.map(block => block.blockId),
          }],
        },
      };
    });
    const blocks = sourcedBlocks.length > 0 ? sourcedBlocks : [{
      blockId: 'mock-block-1',
      title: limited(`Mock ${level} learning-plan placeholder`, learningPlanLimitsV1.title),
      learningObjective: limited(
        `At ${level} level, review this deterministic placeholder. No prepared source content was available.`,
        learningPlanLimitsV1.objective,
      ),
      provenance: { kind: 'generated' as const, disclosure: 'generated_without_source' as const },
    }];
    const subject = request.topic ?? 'prepared sources';

    return {
      contractVersion: learningPlanContractVersion,
      kind: 'learning_plan',
      targetLevel: request.targetLevel,
      title: limited(`Mock ${level} learning plan: ${subject}`, learningPlanLimitsV1.title),
      modules: [{ moduleId: 'mock-module-1', title: `Mock ${level} module`, blocks }],
      warnings,
      unusableSources,
    };
  }
}
