import { createLlmModel, makeLlmModelPort, readLlmConfig } from './llm-provider.ts';
import { ModelLearningPlanGenerator } from './model-adapter.ts';
import { revisionQuizMockGenerator } from './revision-quiz-mock.ts';
import { buildS3Service, listenOnLoopback, maximumS3ModelTimeoutMs } from './server.ts';

function localPort(): number {
  const raw = process.env.KNOWLEDGE_S3_PORT ?? '4333';
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65_535)
    throw new Error('KNOWLEDGE_S3_PORT must be an integer from 1 to 65535.');
  return value;
}

// Real learning-plan generation uses the same provider configuration as S2 (LLM_PROVIDER, LLM_MODEL and the
// provider key). Without a key the runtime stays mock-only. Each request must still opt in with the model headers.
const llm = readLlmConfig(process.env);
const modelGenerator = llm ? new ModelLearningPlanGenerator(makeLlmModelPort(createLlmModel(llm))) : undefined;
// Revision quizzes need separate explicit opt-in.
const quizMock = process.env.KNOWLEDGE_S3_QUIZ_MOCK === '1';
const app = buildS3Service({
  modelModeEnabled:modelGenerator !== undefined,
  ...(modelGenerator ? { modelGenerator, modelTimeoutMs:maximumS3ModelTimeoutMs } : {}),
  revisionTrueFalseMockEnabled:process.env.KNOWLEDGE_S3_TRUE_FALSE_MOCK==='1',
  ...(quizMock ? { revisionQuizEnabled:true, revisionQuizGenerator:revisionQuizMockGenerator } : {}),
});
const address = await listenOnLoopback(app, localPort());
console.log(llm
  ? `Knowledge S3: ${address} (loopback only; learning plans via ${llm.provider} ${llm.model} on explicit model requests, mock otherwise)`
  : `Knowledge S3 mock: ${address} (loopback only; no LLM key configured, not a production generator)`);
