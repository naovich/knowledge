/** Pedagogical text-only handoff. No image, owner identity, score or storage fields. */
export type VisualCorrectionInput = Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  verifiedTranscription: string;
  criteria: ReadonlyArray<Readonly<{ id: string; description: string }>>;
}>;

export type VisualCorrectionFinding = Readonly<{
  criterionId: string;
  verdict: 'met' | 'needs_work' | 'missing';
  answerExcerpt: string | null;
  explanation: string;
}>;

export type VisualCorrectionResult = Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  status: 'feedback';
  findings: ReadonlyArray<VisualCorrectionFinding>;
  nextStep: string;
}> | Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  status: 'uncertain';
  clarification: string;
}>;
