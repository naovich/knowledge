import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { makeApi } from './server.ts';
import { persistenceConfigFromEnv } from './persistence.ts';
import { revisionPhotoOcrEnabledFromEnv } from './revision-photo-config.ts';

function port(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error(name + ' doit être un port TCP valide.');
  return value;
}

function optionalPort(name: string) {
  const raw = process.env[name];
  if (raw === undefined || !raw.trim()) return undefined;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error(name + ' doit être un port TCP valide.');
  return value;
}

function s2Mode() {
  const value = process.env.KNOWLEDGE_S2_MODE ?? 'mock';
  if (!['mock', 'llm', 'off'].includes(value))
    throw new Error('KNOWLEDGE_S2_MODE doit valoir mock, llm ou off.');
  return value as 'mock' | 'llm' | 'off';
}

function s4Mode() {
  const value = process.env.KNOWLEDGE_S4_MODE ?? 'off';
  if (!['mock', 'llm', 'off'].includes(value))
    throw new Error('KNOWLEDGE_S4_MODE doit valoir mock, llm ou off.');
  return value as 'mock' | 'llm' | 'off';
}

const persistence = persistenceConfigFromEnv(process.env);
if (persistence.driver === 'postgres' && !process.env.KNOWLEDGE_DATA_DIR?.trim())
  throw new Error('Le pilote PostgreSQL exige un KNOWLEDGE_DATA_DIR explicite et séparé.');
const dataDir = process.env.KNOWLEDGE_DATA_DIR
  ? resolve(process.env.KNOWLEDGE_DATA_DIR)
  : fileURLToPath(new URL('../../../.knowledge-data', import.meta.url));
const portNumber = port('KNOWLEDGE_API_PORT', 4320);
const revisionPhotoOcrEnabled=revisionPhotoOcrEnabledFromEnv(process.env);
const s1Port = port('KNOWLEDGE_S1_PORT', 4331);
const mode = s2Mode();
const s2Port = mode === 'off' ? undefined : port('KNOWLEDGE_S2_PORT', 4332);
const s3Port = optionalPort('KNOWLEDGE_S3_PORT');
const webPort = port('KNOWLEDGE_WEB_PORT', 5173);
// S4 (external research, E8 and E9) is off unless KNOWLEDGE_S4_MODE asks for it: it needs its own server.
const researchMode = s4Mode();
const s4Port = researchMode === 'off' ? undefined : port('KNOWLEDGE_S4_PORT', 4334);
const configuredPorts = [portNumber, s1Port, webPort, ...(s2Port === undefined ? [] : [s2Port]), ...(s3Port === undefined ? [] : [s3Port]), ...(s4Port === undefined ? [] : [s4Port])];
if (new Set(configuredPorts).size !== configuredPorts.length) throw new Error('Choisis des ports API, S1, S2, S3, S4 et web différents.');
const s3QuizMockEnabled = process.env.KNOWLEDGE_S3_QUIZ_MOCK === '1';
const s3QuizModelEnabled = process.env.KNOWLEDGE_S3_QUIZ_MODEL === '1';
const s3OpenQuestionModelEnabled = process.env.KNOWLEDGE_S3_OPEN_QUESTION_MODEL === '1';
if(s3OpenQuestionModelEnabled&&s3Port===undefined)throw new Error('Les questions ouvertes écrites par le modèle exigent un port S3 explicite.');
if(s3QuizModelEnabled&&s3Port===undefined)throw new Error('Le QCM généré par le modèle exige un port S3 explicite.');
const s3TrueFalseMockEnabled = process.env.KNOWLEDGE_S3_TRUE_FALSE_MOCK === '1';
if(s3TrueFalseMockEnabled&&s3Port===undefined)throw new Error('Le vrai/faux simulé exige un port S3 explicite.');
const s3TrueFalseModelEnabled = process.env.KNOWLEDGE_S3_TRUE_FALSE_MODEL === '1';
const s3FlashcardModelEnabled = process.env.KNOWLEDGE_S3_FLASHCARD_MODEL === '1';
const s3TutorModelEnabled = process.env.KNOWLEDGE_S3_TUTOR_MODEL === '1';
const s3ChapterWritingModelEnabled = process.env.KNOWLEDGE_S3_CHAPTER_WRITING_MODEL === '1';
const s3EnrichmentModelEnabled = process.env.KNOWLEDGE_S3_ENRICHMENT_MODEL === '1';
const s3QualificationModelEnabled = process.env.KNOWLEDGE_S3_QUALIFICATION_MODEL === '1';
if(s3QualificationModelEnabled&&s3Port===undefined)throw new Error('Le classement des notions par l’IA exige un port S3 explicite.');
const s3BossModelEnabled = process.env.KNOWLEDGE_S3_BOSS_MODEL === '1';
if(s3BossModelEnabled&&s3Port===undefined)throw new Error('Le boss de chapitre par l’IA exige un port S3 explicite.');
if(s3ChapterWritingModelEnabled&&s3Port===undefined)throw new Error('L’écriture des chapitres par l’IA exige un port S3 explicite.');
if(s3EnrichmentModelEnabled&&s3Port===undefined)throw new Error('La génération de contenu par l’IA exige un port S3 explicite.');
if(s3TutorModelEnabled&&s3Port===undefined)throw new Error('L’assistant IA exige un port S3 explicite.');
const s3AnswerFeedbackModelEnabled = process.env.KNOWLEDGE_S3_ANSWER_FEEDBACK_MODEL === '1';
if(s3AnswerFeedbackModelEnabled&&s3Port===undefined)throw new Error('La correction des réponses par le modèle exige un port S3 explicite.');
if(s3FlashcardModelEnabled&&s3Port===undefined)throw new Error('Les flashcards écrites par le modèle exigent un port S3 explicite.');
if(s3TrueFalseModelEnabled&&s3Port===undefined)throw new Error('Le vrai/faux écrit par le modèle exige un port S3 explicite.');
if(s3QuizMockEnabled&&s3Port===undefined)throw new Error('Le QCM simulé exige un port S3 explicite.');
// The real S3 plan preview is an explicit opt-in; S3 itself needs KNOWLEDGE_S3_MODEL_MODE=1 and an LLM key (same configuration as S2).
const s3TopicModelEnabled = process.env.KNOWLEDGE_S3_TOPIC_MODEL === '1';
if(s3TopicModelEnabled&&s3Port===undefined)throw new Error('Le plan par l’IA depuis un sujet exige un port S3 explicite.');
const s3ModelPreviewEnabled = process.env.KNOWLEDGE_S3_MODEL_PREVIEW === '1';
if(s3ModelPreviewEnabled&&s3Port===undefined)throw new Error('L’aperçu de plan par le modèle S3 exige un port S3 explicite.');
// S3 gives the model up to 165 s after receiving the request: the API waits longer so S3's own timeout is reported.
const server = await makeApi({ s3QuizMockEnabled, s3QuizModelEnabled, s3OpenQuestionModelEnabled, s3TrueFalseMockEnabled, s3TrueFalseModelEnabled, s3FlashcardModelEnabled, s3AnswerFeedbackModelEnabled, s3TutorModelEnabled, s3EnrichmentModelEnabled, s3ChapterWritingModelEnabled, s3QualificationModelEnabled, s3BossModelEnabled, s3TopicModelEnabled, s3ModelPreviewEnabled, ...(s3ModelPreviewEnabled ? { s3ModelTimeoutMs: 175_000 } : {}), revisionPhotoOcrEnabled, dataDir, s1Port, s2Port, s2Mode: mode, s3Port, s4Port, s4Mode: researchMode, enrichmentScheduleEveryMs: 15 * 60_000, webPort, persistence });
server.listen(portNumber, '127.0.0.1', () => {
  console.log('Knowledge API : http://127.0.0.1:' + portNumber + ' (local uniquement)');
});
