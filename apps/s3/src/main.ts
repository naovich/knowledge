import { createLlmModel, makeLlmModelPort, readMaxOutputTokens, readModelModeConfig } from './llm-provider.ts';
import { ModelLearningPlanGenerator } from './model-adapter.ts';
import { revisionQuizMockGenerator } from './revision-quiz-mock.ts';
import { makeModelChapterBoss, makeModelChapterWriting, makeModelNotionEnrichment, makeModelTutor, makeModelAnswerFeedback, makeModelFlashcards, makeModelOpenQuestion, makeModelRevisionQuizGenerator } from './revision-quiz-model.ts';
import { makeModelTrueFalse } from './revision-true-false-model.ts';
import { makeModelTopicPlan } from './topic-plan-model.ts';
import { makeModelConceptQualification } from './concept-qualification-llm.ts';
import { buildS3Service, listenOnLoopback, maximumS3ModelTimeoutMs } from './server.ts';

function localPort(): number {
  const raw = process.env.KNOWLEDGE_S3_PORT ?? '4333';
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65_535)
    throw new Error('KNOWLEDGE_S3_PORT must be an integer from 1 to 65535.');
  return value;
}

// Real learning-plan generation needs KNOWLEDGE_S3_MODEL_MODE=1 and uses the same provider configuration as S2
// (LLM_PROVIDER, LLM_MODEL and the provider key). Each request must still opt in with the model headers.
const llm = readModelModeConfig(process.env);
const modelGenerator = llm
  ? new ModelLearningPlanGenerator(makeLlmModelPort(createLlmModel(llm), undefined, { maxOutputTokens: readMaxOutputTokens(process.env) }))
  : undefined;
// Revision quizzes: real model questions in model mode, otherwise the explicit simulated pilot opt-in.
const quizMock = process.env.KNOWLEDGE_S3_QUIZ_MOCK === '1';
// A real model QCM sends the cited passage to the provider: it needs its own opt-in, on top of model mode.
const quizModel = llm && process.env.KNOWLEDGE_S3_QUIZ_MODEL === '1' ? makeModelRevisionQuizGenerator(createLlmModel(llm)) : undefined;
// Same rule for open revision questions: the notion's support goes to the provider only with this opt-in.
const openQuestionModel = llm && process.env.KNOWLEDGE_S3_OPEN_QUESTION_MODEL === '1' ? makeModelOpenQuestion(createLlmModel(llm)) : undefined;
// And for true/false statements.
const trueFalseModel = llm && process.env.KNOWLEDGE_S3_TRUE_FALSE_MODEL === '1' ? makeModelTrueFalse(createLlmModel(llm)) : undefined;
// And for flashcards: the saved text of each chosen notion goes to the provider.
const flashcardModel = llm && process.env.KNOWLEDGE_S3_FLASHCARD_MODEL === '1' ? makeModelFlashcards(createLlmModel(llm)) : undefined;
// And for correcting written answers: the question, the saved reference and the learner's answer go to the provider.
const answerFeedbackModel = llm && process.env.KNOWLEDGE_S3_ANSWER_FEEDBACK_MODEL === '1' ? makeModelAnswerFeedback(createLlmModel(llm)) : undefined;
// And for the contextual tutor: the active notion's saved text and the conversation go to the provider.
const tutorModel = llm && process.env.KNOWLEDGE_S3_TUTOR_MODEL === '1' ? makeModelTutor(createLlmModel(llm)) : undefined;
// Course content for a notion (examples, revision sheet, practical case): the notion's saved text goes to the provider.
const enrichmentModel = llm && process.env.KNOWLEDGE_S3_ENRICHMENT_MODEL === '1' ? makeModelNotionEnrichment(createLlmModel(llm)) : undefined;
// The lessons of a chapter: its titles, its notions' definitions and the document passages behind its sections go to the provider.
const chapterWritingModel = llm && process.env.KNOWLEDGE_S3_CHAPTER_WRITING_MODEL === '1' ? makeModelChapterWriting(createLlmModel(llm)) : undefined;
const chapterBossModel = llm && process.env.KNOWLEDGE_S3_BOSS_MODEL === '1' ? makeModelChapterBoss(createLlmModel(llm)) : undefined;
// A course outline from a topic alone: only the topic, the objective and the level go to the provider.
// Semantic qualification of detected notions: candidate titles/descriptions and the course's notion titles/definitions go to the provider.
const qualificationModel = llm && process.env.KNOWLEDGE_S3_QUALIFICATION_MODEL === '1' ? makeModelConceptQualification(createLlmModel(llm)) : undefined;
const topicPlanModel = llm && process.env.KNOWLEDGE_S3_TOPIC_MODEL === '1' ? makeModelTopicPlan(createLlmModel(llm)) : undefined;
const app = buildS3Service({
  ...(topicPlanModel ? { topicPlanModel } : {}),
  ...(enrichmentModel ? { enrichmentModel } : {}),
  ...(chapterWritingModel ? { chapterWritingModel } : {}),
  ...(qualificationModel ? { qualificationModel } : {}),
  ...(chapterBossModel ? { chapterBossModel } : {}),
  ...(tutorModel ? { tutorModel } : {}),
  ...(answerFeedbackModel ? { answerFeedbackModel } : {}),
  ...(flashcardModel ? { flashcardModel } : {}),
  ...(trueFalseModel ? { trueFalseModel } : {}),
  modelModeEnabled:modelGenerator !== undefined,
  ...(modelGenerator ? { modelGenerator, modelTimeoutMs:maximumS3ModelTimeoutMs } : {}),
  ...(openQuestionModel ? { openQuestionModel } : {}),
  revisionTrueFalseMockEnabled:process.env.KNOWLEDGE_S3_TRUE_FALSE_MOCK==='1',
  ...(quizModel ? { revisionQuizEnabled:true, revisionQuizGenerator:quizModel, revisionQuizGeneration:'model' as const, revisionQuizTimeoutMs:25_000 }
    : quizMock ? { revisionQuizEnabled:true, revisionQuizGenerator:revisionQuizMockGenerator } : {}),
});
const address = await listenOnLoopback(app, localPort());
console.log(llm
  ? `Knowledge S3: ${address} (loopback only; learning plans${quizModel ? ' and revision quizzes' : ''} via ${llm.provider} ${llm.model}; plans need explicit model requests)`
  : `Knowledge S3 mock: ${address} (loopback only; model mode off, not a production generator)`);
