import { revisionQuizMockGenerator } from './revision-quiz-mock.ts';
import { buildS3Service, listenOnLoopback } from './server.ts';

function localPort(): number {
  const raw = process.env.KNOWLEDGE_S3_PORT ?? '4333';
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65_535)
    throw new Error('KNOWLEDGE_S3_PORT must be an integer from 1 to 65535.');
  return value;
}

// Standalone runtime remains mock-only; revision quizzes need separate explicit opt-in.
const quizMock = process.env.KNOWLEDGE_S3_QUIZ_MOCK === '1';
const app = buildS3Service({
  modelModeEnabled:false,
  revisionTrueFalseMockEnabled:process.env.KNOWLEDGE_S3_TRUE_FALSE_MOCK==='1',
  ...(quizMock ? { revisionQuizEnabled:true, revisionQuizGenerator:revisionQuizMockGenerator } : {}),
});
const address = await listenOnLoopback(app, localPort());
console.log(`Knowledge S3 mock: ${address} (loopback only; not a production generator)`);
