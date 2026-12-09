export const learningPlanContractVersion = '1' as const;

export type LearningPlanTargetLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export type LearningPlanSourceBlockV1 = {
  blockId: string;
  text: string;
};

export type LearningPlanSemanticSummaryV1 = {
  text: string;
  sourceBlockIds: string[];
};

export type LearningPlanKeyIdeaV1 = {
  text: string;
  sourceBlockIds: string[];
};

export type LearningPlanConceptCandidateV1 = {
  label: string;
  definition?: string;
  sourceBlockIds: string[];
};

export type LearningPlanSemanticAnalysisV1 = {
  summary?: LearningPlanSemanticSummaryV1;
  keyIdeas?: LearningPlanKeyIdeaV1[];
  conceptCandidates?: LearningPlanConceptCandidateV1[];
};

export type LearningPlanSourceV1 = {
  sourceId: string;
  blocks: LearningPlanSourceBlockV1[];
  semanticAnalysis?: LearningPlanSemanticAnalysisV1;
};

export type LearningPlanRequestV1 = {
  contractVersion: typeof learningPlanContractVersion;
  task: 'learning_plan';
  targetLevel: LearningPlanTargetLevel;
  topic?: string;
  objective?: string;
  sources: LearningPlanSourceV1[];
};

export type LearningPlanSourceReferenceV1 = {
  sourceId: string;
  blockIds: string[];
};

export type LearningPlanSourceProvenanceV1 = {
  kind: 'source';
  references: LearningPlanSourceReferenceV1[];
};

export type LearningPlanGeneratedProvenanceV1 = {
  kind: 'generated';
  disclosure: 'generated_without_source';
};

export type LearningPlanProvenanceV1 =
  | LearningPlanSourceProvenanceV1
  | LearningPlanGeneratedProvenanceV1;

/**
 * Optional, additive (backward-compatible) structured notion proposed for a plan block.
 *
 * A notion is never derived from a title: it must cite exact source blocks, and every
 * cited (sourceId, blockId) must also be cited by the enclosing block's `source`
 * provenance. Blocks with `generated` provenance cannot carry notions. The label may
 * not merely repeat the block or module title. Absence of `notions` is the v1 baseline.
 */
export type LearningPlanGeneratedNotionV1 = {
  notionId: string;
  label: string;
  definition?: string;
  references: LearningPlanSourceReferenceV1[];
};

export type LearningPlanBlockV1 = {
  blockId: string;
  title: string;
  learningObjective: string;
  provenance: LearningPlanProvenanceV1;
  /** Optional. Omit when no source-backed notion is proposed; an empty array is rejected. */
  notions?: LearningPlanGeneratedNotionV1[];
};

export type LearningPlanModuleV1 = {
  moduleId: string;
  title: string;
  blocks: LearningPlanBlockV1[];
};

export type LearningPlanWarningCodeV1 =
  | 'SOURCE_UNUSED'
  | 'SOURCE_PARTIAL'
  | 'SOURCE_UNUSABLE'
  | 'PLAN_TRUNCATED'
  | 'OTHER';

export type LearningPlanWarningV1 = {
  code: LearningPlanWarningCodeV1;
  message: string;
  sourceId?: string;
};

export type LearningPlanUnusableReasonV1 =
  | 'NO_BLOCKS'
  | 'UNSUPPORTED_CONTENT'
  | 'INSUFFICIENT_CONTENT'
  | 'INVALID_ANALYSIS'
  | 'OTHER';

export type LearningPlanUnusableSourceV1 = {
  sourceId: string;
  reason: LearningPlanUnusableReasonV1;
  message: string;
};

/** Untyped connection between two distinct notion suggestions in this exact plan.
 * This is a proposal, not a curriculum prerequisite or a persisted Knowledge link. */
export type LearningPlanSuggestedNotionLinkV1 = {
  fromNotionId: string;
  toNotionId: string;
};

/** A contextual tag for a notion in this exact plan. The receiving course chooses scope. */
export type LearningPlanSuggestedNotionTagV1 = {
  notionId: string;
  label: string;
  context: string;
};

export type LearningPlanResultV1 = {
  contractVersion: typeof learningPlanContractVersion;
  kind: 'learning_plan';
  targetLevel: LearningPlanTargetLevel;
  title: string;
  modules: LearningPlanModuleV1[];
  notionLinks?: LearningPlanSuggestedNotionLinkV1[];
  notionTags?: LearningPlanSuggestedNotionTagV1[];
  warnings: LearningPlanWarningV1[];
  unusableSources: LearningPlanUnusableSourceV1[];
};

/** A future S3 adapter supplies this dependency. This package supplies no implementation. */
export type LearningPlanGeneratorV1 = {
  generate(request: LearningPlanRequestV1): Promise<unknown>;
};


/** Separate mock-only wire version for an explicit topic without sources. */
export const topicLearningPlanContractVersion = '2' as const;
export type TopicLearningPlanRequestV2 = Omit<LearningPlanRequestV1, 'contractVersion'|'topic'|'objective'|'sources'> & {
  contractVersion: typeof topicLearningPlanContractVersion;
  topic: string;
  objective: string;
  sources: [];
};
export type TopicLearningPlanResultV2 = Omit<LearningPlanResultV1, 'contractVersion'|'notionLinks'|'notionTags'> & {
  contractVersion: typeof topicLearningPlanContractVersion;
};
