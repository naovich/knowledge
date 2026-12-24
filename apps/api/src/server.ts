import {answerPhotoMaxBytes,inspectAnswerPhoto} from '../../../packages/revision-photo/inspection.mts';
import {makeLocalActivity} from './local-activity.ts';
import {makeProgress} from './progress.ts';
import {classifyBookNotions} from './book-known-notions.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import Fastify, { type FastifyInstance } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';

import { backupName, BackupError, openTemporaryBackup, removeAbandonedBackups } from './backup.ts';
import { ApiError, docMime, docxMime, imageMime, isBookKind, isLegacyWord, isMediaKind, mediaKind, mediaMime, type Source, sourceDisplayName, webPageUrl, wordMime } from './model.ts';
import { makeSourceStore } from './storage.ts';
import {bookPartPassages,bookPartPrepared,bookParts,makeBookStudy} from './book-study.ts';
import { buildLearningEvidence } from './learning-evidence.ts';
import { makeReadingMarkStore } from './reading-marks.ts';
import {makeLearningPreferences} from './learning-preferences.ts';
import { defaultWorkspaceName, makeLocalWorkspace } from './local-workspace.ts';
import { learningNoteScope, makeLearningNoteStore } from './learning-notes.ts';
import { makeDetectedNotionActions, makeQualifiedNotions, qualificationAnalysisRevision } from './s3-qualified-notions.ts';
import { compareSelectedCourses } from './s3-comparison-courses.ts';
import { makeDetectionDecisionStore } from './detection-decisions.ts';
import { makeSourceAttachmentStore, parseAttachmentTarget, type AttachmentTarget } from './source-attachments.ts';
import { handleDomainRequest } from './domains.ts';
import { handleCourseRequest } from './courses.ts';
import { handleCourseStructureRequest, makeCourseStructureStore } from './course-structure.ts';
import { handleNotionRequest, makeNotionStore } from './notions.ts';
import { handleNotionLinkRequest, makeNotionLinkStore } from './notion-links.ts';
import { isSectionKeyedRequest, makeNotionMoves } from './notion-moves.ts';
import { handleTagRequest, makeTagStore } from './tags.ts';
import { prepareSource } from './s1.ts';
import { isDocxContainer, isLegacyDocContainer } from './docx.ts';
import { makeKnowledgePersistence, type PersistenceConfig } from './persistence.ts';
import { makeSemanticAnalysisStore } from './semantic-analysis.ts';
import { makeLoopbackTrueFalseTransport } from './s3-revision-true-false-transport.ts';
import { makeLoopbackS3FlashcardTransport } from './s3-revision-flashcard-transport.ts';
import { makeRevisionApi } from './revision-api.ts';
import { makeRevisionVisualOcr } from './revision-visual-ocr.ts';
import { makeRevisionVisualFeedback } from './revision-visual-feedback.ts';
import { makePracticeAnswerFeedback, makeRevisionAnswerFeedback } from './revision-answer-feedback.ts';
import { makeChapterBoss } from './chapter-boss.ts';
import { makeBossVictoryStore } from './boss-victories.ts';
import { makeShop, makeShopStore } from './shop.ts';
import { makeNotionTutor, notionTutorText } from './notion-tutor.ts';
import { makeChapterWriting } from './chapter-writing.ts';
import { makeNotionEnrichment } from './notion-enrichment.ts';
import { makeAnnotationStore, makeCriticalAnnotations } from './critical-annotations.ts';
import { makeAdditionStore, makeEnrichments, type KnownNotion } from './enrichments.ts';
import { makeEnrichmentSchedules, makeScheduleStore } from './enrichment-schedules.ts';
import { makeS4Client, type S4Mode } from './s4.ts';
import { makeLoopbackS3RevisionQuizTransport } from './s3-revision-quiz-transport.ts';
import { makeLoopbackS3OpenQuestionTransport } from './s3-revision-open-question-transport.ts';
import type { S2ExecutionMode } from './s2.ts';
import { makeS3CoursePlanHandler } from './s3-course-plan.ts';
import { makeModelPreviewReports } from './model-preview-reports.ts';
import { makeS3CourseProposalRegistry } from './s3-course-proposal-registry.ts';

const headerSlack = 64 * 1024;
const defaultPdfSize = 25 * 1024 * 1024;
const contextLimit = 2000;
const maxTextBytes = 512 * 1024;
const textTooLarge = () => new ApiError(413, 'TEXT_TOO_LARGE', 'Le texte dépasse 512 Kio en UTF-8.');
const tooLarge = () => new ApiError(413, 'PDF_TOO_LARGE', 'Le PDF dépasse la taille maximale autorisée.');

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const serialized = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(serialized) });
  res.end(serialized);
}

async function bodyBuffer(req: IncomingMessage, limit: number, oversize = tooLarge): Promise<Buffer> {
  const rawLength = req.headers['content-length'];
  if (rawLength !== undefined && (!/^\d+$/.test(rawLength) || Number(rawLength) > limit)) throw oversize();
  return await new Promise((resolve, reject) => {
    let count = 0;
    const chunks: Buffer[] = [];
    const clean = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAbort);
    };
    const onData = (chunk: Buffer) => {
      count += chunk.byteLength;
      if (count > limit) {
        req.pause();
        clean();
        reject(oversize());
      } else chunks.push(chunk);
    };
    const onEnd = () => { clean(); resolve(Buffer.concat(chunks, count)); };
    const onError = () => { clean(); reject(new ApiError(400, 'UPLOAD_ABORTED', 'Le transfert a été interrompu.')); };
    const onAbort = onError;
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAbort);
    req.on('data', onData);
  });
}

async function readUpload(req: IncomingMessage, maxPdfBytes: number, kind: 'pdf' | 'docx' | 'image' | 'media') {
  const limitError = kind === 'pdf' ? tooLarge : kind === 'media' ? () => new ApiError(413, 'MEDIA_TOO_LARGE', 'Le fichier audio ou vidéo dépasse la taille maximale autorisée.') : kind==='image'?()=>new ApiError(413,'IMAGE_TOO_LARGE','L’image dépasse 8 Mio.'):() => new ApiError(413, 'DOCX_TOO_LARGE', 'Le fichier Word dépasse la taille maximale autorisée.');
  const invalid = () => kind === 'media' ? new ApiError(415, 'INVALID_MEDIA', 'Choisis un fichier audio (MP3, M4A, WAV) ou vidéo (MP4, WebM) valide.') : kind === 'pdf' ? new ApiError(415, 'INVALID_PDF', 'Le fichier doit être un PDF avec un nom de fichier simple.') :
    kind==='image'?new ApiError(415,'INVALID_IMAGE','Choisis une image JPEG ou PNG lisible, de 8 Mio maximum et aux dimensions acceptées.'):new ApiError(415, 'INVALID_DOCX', 'Choisis un document Word .doc ou .docx valide.');
  const type = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data(?:;|$)/i.test(type) || type.length > 200)
    throw new ApiError(415, 'MULTIPART_REQUIRED', 'Envoie le fichier avec un formulaire multipart.');
  const body = await bodyBuffer(req, maxPdfBytes + headerSlack, limitError);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': type } }).formData();
  } catch {
    throw new ApiError(400, 'INVALID_MULTIPART', 'Le formulaire multipart est invalide.');
  }
  if ([...form.keys()].some(field => field !== 'file' && field !== 'context') ||
    form.getAll('file').length !== 1 || form.getAll('context').length > 1)
    throw new ApiError(400, 'INVALID_MULTIPART', 'Un seul champ file et un champ context facultatif sont autorisés.');
  const file = form.get('file');
  const context = form.get('context');
  if (context !== null && (typeof context !== 'string' || context.length > contextLimit))
    throw new ApiError(400, 'INVALID_CONTEXT', 'Le contexte doit être un texte de 2 000 caractères maximum.');
  if (typeof file === 'string' || !file)
    throw new ApiError(400, kind === 'media' ? 'MEDIA_REQUIRED' : kind === 'pdf' ? 'PDF_REQUIRED' : kind==='image'?'IMAGE_REQUIRED':'DOCX_REQUIRED', 'Sélectionne un fichier non vide.');
  if (file.size > maxPdfBytes) throw limitError();
  const filename = file.name.normalize('NFC');
  const expectedMime=kind==='media'?mediaMime(filename):kind==='image'?imageMime(filename):
    kind==='pdf'&&/\.pdf$/i.test(filename)?'application/pdf':kind==='docx'&&/\.docx$/i.test(filename)?docxMime:kind==='docx'&&isLegacyWord(filename)?docMime:null;
  if (!expectedMime || Buffer.byteLength(filename)>180 || /[\u0000-\u001f\u007f/\\]/.test(filename) ||
    ![expectedMime,'application/octet-stream',''].includes(file.type)) throw invalid();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if(kind==='image'){
    try{await inspectAnswerPhoto(new Blob([bytes],{type:expectedMime}));}catch{throw invalid();}
    return {filename,context:(context??'').trim(),bytes};
  }
  if (kind === 'media') {
    if (!isMediaContainer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), mediaMime(filename)!)) throw invalid();
    return { filename, context: (context ?? '').trim(), bytes };
  }
  if (kind === 'docx') {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (!(isLegacyWord(filename) ? isLegacyDocContainer(buffer) : isDocxContainer(buffer))) throw invalid();
    return { filename, context: (context ?? '').trim(), bytes };
  }
  const header = Buffer.from(bytes.subarray(0, 9)).toString('ascii');
  const tail = Buffer.from(bytes.subarray(-4096)).toString('latin1');
  if (!/^%PDF-[12]\.\d[\r\n]/.test(header) || !/%%EOF[\x00\t\n\f\r ]*$/.test(tail))
    throw new ApiError(415, 'INVALID_PDF', 'La signature ou la fin du PDF est invalide.');
  return { filename, context: (context ?? '').trim(), bytes };
}

/** Signature check so a renamed file never reaches S1: MP3 (ID3 or frame sync), WAV (RIFF/WAVE), MP4/M4A (ftyp), WebM (EBML). */
function isMediaContainer(bytes: Buffer, mime: string) {
  if (bytes.length < 12) return false;
  if (mime === 'audio/mpeg') return bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
  if (mime === 'audio/wav') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WAVE';
  if (mime === 'audio/mp4' || mime === 'video/mp4') return bytes.subarray(4, 8).toString('latin1') === 'ftyp';
  return bytes.readUInt32BE(0) === 0x1a45dfa3;
}

async function readPastedText(req: IncomingMessage) {
  const type = (req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json')
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le texte dans un objet JSON UTF-8.');
  const raw = await bodyBuffer(req, maxTextBytes * 6 + headerSlack, textTooLarge);
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as unknown;
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Le JSON UTF-8 est invalide.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(field => field !== 'text' && field !== 'title' && field !== 'context'))
    throw new ApiError(400, 'INVALID_TEXT_INPUT', 'Utilise les champs text, title et context.');
  const { text, title, context } = input as Record<string, unknown>;
  if (typeof text !== 'string' || !text.isWellFormed())
    throw new ApiError(400, 'INVALID_TEXT', 'Le texte doit être un contenu Unicode valide.');
  if (Buffer.byteLength(text, 'utf8') > maxTextBytes) throw textTooLarge();
  if (!text.trim()) throw new ApiError(400, 'EMPTY_TEXT', 'Le texte est vide.');
  if (title !== undefined && (typeof title !== 'string' || title.length > 160 || !title.isWellFormed() || /[\u0000-\u001f\u007f]/.test(title)))
    throw new ApiError(400, 'INVALID_TITLE', 'Le titre doit être un texte de 160 caractères maximum.');
  if (context !== undefined && (typeof context !== 'string' || context.length > contextLimit || !context.isWellFormed()))
    throw new ApiError(400, 'INVALID_CONTEXT', 'Le contexte doit être un texte de 2 000 caractères maximum.');
  return { bytes: Buffer.from(text, 'utf8'), context: context?.trim() ?? '', title: title?.trim() || 'Texte sans titre' };
}

async function readWebPage(req: IncomingMessage) {
  const type = (req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json')
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie l’adresse de la page dans un objet JSON UTF-8.');
  const raw = await bodyBuffer(req, 16 * 1024, () => new ApiError(413, 'WEB_PAGE_TOO_LARGE', 'La demande d’import dépasse la taille maximale.'));
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as unknown;
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Le JSON UTF-8 est invalide.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(field => field !== 'url' && field !== 'context'))
    throw new ApiError(400, 'INVALID_WEB_PAGE_INPUT', 'Utilise les champs url et context.');
  const { url, context } = input as Record<string, unknown>;
  const address = webPageUrl(url);
  if (!address)
    throw new ApiError(400, 'INVALID_WEB_PAGE_URL', 'Saisis l’adresse complète d’une page web publique, commençant par http:// ou https://.');
  if (context !== undefined && (typeof context !== 'string' || context.length > contextLimit || !context.isWellFormed()))
    throw new ApiError(400, 'INVALID_CONTEXT', 'Le contexte doit être un texte de 2 000 caractères maximum.');
  return { url: address, context: context?.trim() ?? '' };
}

async function readS2Options(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les options S2 au format JSON.');
  const bytes = await bodyBuffer(req, 4 * 1024, () =>
    new ApiError(413, 'S2_OPTIONS_TOO_LARGE', 'Les options S2 dépassent la taille maximale.'));
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
  catch { throw new ApiError(400, 'INVALID_S2_OPTIONS', 'Les options S2 ne sont pas un JSON valide.'); }
}

export type ApiConfig = {
  dataDir: string;
  s1Port: number;
  /** Test seam: resolves a web page host to its IP addresses before S1 fetches it (defaults to DNS). */
  resolveWebHost?: (host: string) => Promise<string[]>;
  webPort: number;
  maxPdfBytes?: number;
  s1TimeoutMs?: number;
  s1MediaTimeoutMs?: number;
  s2Port?: number;
  s2TimeoutMs?: number;
  s2Mode?: S2ExecutionMode;
  s3Port?: number;
  s3TimeoutMs?: number;
  s3ModelTimeoutMs?: number;
  s3QuizMockEnabled?: boolean;
  /** Real QCM from S3 model mode (KNOWLEDGE_S3_QUIZ_MODEL=1); takes precedence over the simulated pilot. */
  s3QuizModelEnabled?: boolean;
  /** Real open revision questions from S3 model mode (KNOWLEDGE_S3_OPEN_QUESTION_MODEL=1). */
  s3OpenQuestionModelEnabled?: boolean;
  s3TrueFalseMockEnabled?: boolean;
  /** Real true/false statements written by the model through S3 (KNOWLEDGE_S3_TRUE_FALSE_MODEL=1); wins over the mock. */
  s3TrueFalseModelEnabled?: boolean;
  /** Real flashcards written by the model through S3 (KNOWLEDGE_S3_FLASHCARD_MODEL=1). */
  s3FlashcardModelEnabled?: boolean;
  /** Contextual AI tutor on a notion through S3 (KNOWLEDGE_S3_TUTOR_MODEL=1). */
  s3TutorModelEnabled?: boolean;
  /** Course content proposals for a notion through S3 (KNOWLEDGE_S3_ENRICHMENT_MODEL=1). */
  s3EnrichmentModelEnabled?: boolean;
  /** Lessons of a chapter through S3, document passages included (KNOWLEDGE_S3_CHAPTER_WRITING_MODEL=1). */
  s3ChapterWritingModelEnabled?: boolean;
  /** E2-US05/E2-US13: semantic qualification of detected notions by the S3 model (KNOWLEDGE_S3_QUALIFICATION_MODEL=1 on both). */
  s3QualificationModelEnabled?: boolean;
  s3BossModelEnabled?: boolean;
  /** Real correction of written answers by the model through S3 (KNOWLEDGE_S3_ANSWER_FEEDBACK_MODEL=1). */
  s3AnswerFeedbackModelEnabled?: boolean;
  s3ModelPreviewEnabled?: boolean;
  /** Real course outline from a topic alone; S3 needs KNOWLEDGE_S3_TOPIC_MODEL=1 too. */
  s3TopicModelEnabled?: boolean;
  revisionPhotoOcrEnabled?: boolean;
  /** S4 (Research & Critique API) on the loopback; `off` or no port disables external research (E8, E9). */
  s4Port?: number;
  s4Mode?: S4Mode | 'off';
  /** E8-US03: how often due enrichment schedules are run (main.ts sets it; tests leave it off). */
  enrichmentScheduleEveryMs?: number;
  /** Integration-test pilot only: the production entrypoint never enables simulated grading. */
  revisionVisualFeedbackMockEnabled?: boolean;
  persistence?: PersistenceConfig;
};

export async function buildApi(config: ApiConfig): Promise<FastifyInstance> {
  const persistence = await makeKnowledgePersistence(config.dataDir, config.persistence);
  try {
    const store = await makeSourceStore(config.dataDir);
    const semanticAnalysis = await makeSemanticAnalysisStore(config.dataDir, store, {
      port: config.s2Port, timeoutMs: config.s2TimeoutMs, mode: config.s2Mode,
    });
    const { domains, courses } = persistence;
  const courseStructure = await makeCourseStructureStore(config.dataDir, async (domainId, courseId) => {
    const course = (await courses.list(domainId)).find(item => item.id === courseId);
    if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
    return course;
  }, async (sourceId, blockIds) => {
    const { source, blocks, preparedVersion } = await store.preparedReferences(sourceId, blockIds);
    const sourceName = sourceDisplayName(source);
    return blocks.map(block => ({ sourceId: source.id, sourceName, blockId: block.blockId, preparedVersion,
      ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }) }));
  });
  const notions = await makeNotionStore(config.dataDir, async (domainId, courseId, sectionId) => {
    const section = (await courseStructure.list(domainId, courseId)).find(item => item.id === sectionId && item.kind === 'section');
    if (!section) throw new ApiError(404, 'SECTION_NOT_FOUND', 'Cette section n’existe pas dans ce cours.');
    return section;
  });
  const notionLinks = await makeNotionLinkStore(config.dataDir, { domains, courses, structure: courseStructure, notions });
  const s3Proposals = config.s3Port === undefined ? undefined : makeS3CourseProposalRegistry();
  const handleS3CoursePlanRequest = makeS3CoursePlanHandler({
    courses,
    notionLinks,
    tagStore:()=>tags,
    notions,
    sources: store,
    semanticAnalysis,
    courseStructure,
    ...(s3Proposals ? { proposals: s3Proposals } : {}),
    port: config.s3Port,
    timeoutMs: config.s3TimeoutMs,
    modelTimeoutMs: config.s3ModelTimeoutMs,
    modelPreviewEnabled: config.s3ModelPreviewEnabled,
    topicModelEnabled: config.s3TopicModelEnabled === true,
    ...(config.s3ModelPreviewEnabled&&config.s3Port!==undefined ? {modelPreviewReports:await makeModelPreviewReports(config.dataDir)} : {}),
  });
  const detectionDecisions = await makeDetectionDecisionStore(config.dataDir);
  const qualifiedNotions = makeQualifiedNotions({
    decisions: detectionDecisions,
    port: config.s3Port,
    modelEnabled: config.s3QualificationModelEnabled === true,
    readAnalysis: async (sourceId, partId) => {
      if (partId === undefined) return semanticAnalysis.readConcepts(sourceId);
      return semanticAnalysis.readPartConcepts(sourceId, partId);
    },
    readReferences: (sourceId, ids) => store.preparedReferences(sourceId, ids),
    async readCourseContext(domainId, courseId) {
      const { nodes, structureRevision } = await courseStructure.snapshot(domainId, courseId);
      const sections = nodes.filter(node => node.kind === 'section');
      if (sections.length > 200) throw new ApiError(413, 'QUALIFICATION_TOO_LARGE', 'Ce cours dépasse la taille du pilote local.');
      const rows = [];
      for (const section of sections) {
        rows.push(...await notions.list(domainId, courseId, section.id));
        if (rows.length > 200) throw new ApiError(413, 'QUALIFICATION_TOO_LARGE', 'Ce cours dépasse la taille du pilote local.');
      }
      return { notions: rows, nodes, structureRevision };
    },
  });
  const detectedNotionActions = makeDetectedNotionActions(qualifiedNotions, notions, detectionDecisions);
  const learningNotes = await makeLearningNoteStore(config.dataDir);
  const readingMarks = persistence.readingMarks ?? await makeReadingMarkStore(config.dataDir);
  const learningPreferences = persistence.learningPreferences ?? await makeLearningPreferences(config.dataDir);
  const localWorkspace = persistence.workspace ?? await makeLocalWorkspace(config.dataDir);
  const bookStudy=await makeBookStudy(config.dataDir,store);
  // A real model needs a few seconds per QCM: S3 allows it 25 s, the transport waits 28 s.
  const quiz=config.s3Port===undefined ? undefined :
    config.s3QuizModelEnabled===true ? {sources:store,generation:'model' as const,
      transport:makeLoopbackS3RevisionQuizTransport({port:config.s3Port,deadlineMs:28_000,expectedMode:'model'})} :
    config.s3QuizMockEnabled===true ? {sources:store,transport:makeLoopbackS3RevisionQuizTransport({port:config.s3Port,deadlineMs:10_000})} :
    undefined;
  const trueFalse=config.s3Port===undefined?undefined:
    config.s3TrueFalseModelEnabled===true?{sources:store,generation:'model' as const,transport:makeLoopbackTrueFalseTransport(config.s3Port,22_000,'model')}:
    config.s3TrueFalseMockEnabled===true?{sources:store,transport:makeLoopbackTrueFalseTransport(config.s3Port,8_000)}:undefined;
  const openQuestion = config.s3Port===undefined ? undefined :
    {sources:store,transport:makeLoopbackS3OpenQuestionTransport({port:config.s3Port,deadlineMs:8_000}),
      ...(config.s3OpenQuestionModelEnabled===true?{modelTransport:makeLoopbackS3OpenQuestionTransport({port:config.s3Port,deadlineMs:14_000,mode:'model'})}:{})};
  const revision = await makeRevisionApi(config.dataDir, { domains, courses, structure: courseStructure, notions,
    ...(quiz?{quiz}:{}),...(trueFalse?{trueFalse}:{}),...(openQuestion?{openQuestion}:{}),
    ...(config.s3FlashcardModelEnabled===true&&config.s3Port!==undefined?{flashcard:{transport:makeLoopbackS3FlashcardTransport({port:config.s3Port,deadlineMs:20_000})}}:{}) });
  const revisionVisualOcr=makeRevisionVisualOcr({
    enabled:config.revisionPhotoOcrEnabled===true,port:config.s1Port,
    assertActiveWrittenExercise:(sessionId,exerciseId,revisionNumber)=>revision.sessions.assertWrittenExerciseForOcr(sessionId,exerciseId,revisionNumber),
    readBody:(req,limit)=>bodyBuffer(req,limit,()=>new ApiError(413,'VISUAL_OCR_IMAGE_TOO_LARGE','La copie dépasse 8 Mio.')),
  });
  const revisionVisualFeedback=makeRevisionVisualFeedback({
    port:config.revisionVisualFeedbackMockEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,1024,()=>new ApiError(413,'VISUAL_FEEDBACK_COMMAND_TOO_LARGE','La confirmation dépasse la limite.')),
    readSubmittedCase:(sessionId,attemptId)=>revision.sessions.readSubmittedCaseForVisualFeedback(sessionId,attemptId),
  });
  const answerFeedbackBusy={value:false};
  const revisionAnswerFeedback=makeRevisionAnswerFeedback({
    busy:answerFeedbackBusy,
    port:config.s3AnswerFeedbackModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,1024,()=>new ApiError(413,'ANSWER_FEEDBACK_COMMAND_TOO_LARGE','La demande de correction dépasse la limite.')),
    readSubmittedAnswer:(sessionId,attemptId)=>revision.sessions.readSubmittedWrittenAnswer(sessionId,attemptId),
    recordVerdict:(sessionId,attemptId,verdict)=>revision.sessions.recordAiVerdict(sessionId,attemptId,verdict),
  });
  const practiceAnswerFeedback=makePracticeAnswerFeedback({
    busy:answerFeedbackBusy,
    port:config.s3AnswerFeedbackModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,32*1024,()=>new ApiError(413,'ANSWER_FEEDBACK_COMMAND_TOO_LARGE','La demande de correction dépasse la limite.')),
  });
  const bossVictories=await makeBossVictoryStore(config.dataDir);
  const chapterBoss=makeChapterBoss({
    recordVictory:victory=>bossVictories.add(victory),
    port:config.s3BossModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,4*1024,()=>new ApiError(413,'BOSS_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
    readBookPart:async(sourceId,partId)=>{
      const source=await store.get(sourceId);
      if(!isBookKind(source.kind))throw new ApiError(400,'BOOK_DOCUMENT_REQUIRED','Les questions par chapitre concernent les PDF et les documents Word préparés.');
      if(!source.prepared||!bookParts(source.prepared).parts.some(part=>part.id===partId))
        throw new ApiError(404,'BOOK_PART_NOT_FOUND','Ce chapitre n’existe plus dans la préparation du livre : recharge le parcours.');
      const part=bookPartPassages(source.prepared,partId);
      return part&&{book:source.title||source.filename,...part};
    },
    readChapter:async(domainId,courseId,chapterId)=>{
      const course=await courses.get(domainId,courseId),nodes=await courseStructure.list(domainId,courseId);
      const chapter=nodes.find(node=>node.id===chapterId&&node.kind==='chapter');
      if(!chapter)throw new ApiError(404,'CHAPTER_NOT_FOUND','Ce chapitre n’existe pas dans ce cours.');
      // Same order as the reader (position, then id). A section removed meanwhile is skipped.
      const sections=nodes.filter(node=>node.kind==='section'&&node.parentId===chapter.id)
        .sort((a,b)=>a.position-b.position||(a.id<b.id?-1:a.id>b.id?1:0));
      const found=[];
      for(const section of sections){
        let listed:Awaited<ReturnType<typeof notions.list>>;
        try{listed=await notions.list(domainId,courseId,section.id);}
        catch(error){if(error instanceof ApiError&&error.status===404)continue;throw error;}
        found.push({sectionId:section.id,notions:listed});
      }
      return {course:course.name,chapter:chapter.name,level:course.level,sections:found};
    },
  });
  const readNotionContext=async(domainId:string,courseId:string,sectionId:string,notionId:string)=>{
      const domain=await domains.get(domainId),course=await courses.get(domainId,courseId);
      const section=await courseStructure.get(domainId,courseId,sectionId),notion=await notions.get(domainId,courseId,sectionId,notionId);
      return {domain:domain.name,course:course.name,section:section.name,level:course.level,notion};
  };
  const notionEnrichment=makeNotionEnrichment({
    port:config.s3EnrichmentModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,1024,()=>new ApiError(413,'ENRICHMENT_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
    readContext:readNotionContext,
  });
  // Notion writes share the moves' gate with every other section-keyed request.
  const writeNotion=async<T>(domainId:string,courseId:string,sectionId:string,run:()=>Promise<T>)=>{
    const done=await notionMoves.admit('/api/domains/'+domainId+'/courses/'+courseId+'/sections/'+sectionId+'/notions');
    try{return await run();}finally{done();}
  };
  const chapterWriting=makeChapterWriting({
    port:config.s3ChapterWritingModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,1024,()=>new ApiError(413,'CHAPTER_WRITING_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
    readCourse:async(domainId,courseId)=>{
      const course=await courses.get(domainId,courseId),nodes=await courseStructure.list(domainId,courseId);
      const children=(parentId:string,kind:string)=>nodes.filter(node=>node.kind===kind&&node.parentId===parentId)
        .sort((a,b)=>a.position-b.position||(a.id<b.id?-1:a.id>b.id?1:0));
      const chapters=[];
      for(const chapter of children(courseId,'module').flatMap(module=>children(module.id,'chapter'))){
        const sections=[];
        for(const section of children(chapter.id,'section')){
          try{sections.push({id:section.id,name:section.name,notions:await notions.list(domainId,courseId,section.id)});}
          catch(error){if(error instanceof ApiError&&error.status===404)continue;throw error;}
        }
        chapters.push({id:chapter.id,name:chapter.name,objective:chapter.goal||chapter.description,sections});
      }
      return {name:course.name,level:course.level,chapters};
    },
    readExcerpt:async(domainId,courseId,sectionId)=>{
      const section=await courseStructure.get(domainId,courseId,sectionId);
      const texts:string[]=[];
      for(const sourceId of new Set((section.origin?.refs??[]).map(ref=>ref.sourceId))){
        const refs=section.origin!.refs.filter(ref=>ref.sourceId===sourceId);
        try{
          const {blocks,preparedVersion}=await store.preparedReferences(sourceId,refs.map(ref=>ref.blockId));
          if(refs.every(ref=>ref.preparedVersion===undefined||ref.preparedVersion===preparedVersion))texts.push(...blocks.map(block=>block.text));
        }catch(error){if(!(error instanceof ApiError))throw error;}
      }
      return texts.join('\n\n');
    },
    addSection:(domainId,courseId,chapterId,name)=>courseStructure.create(domainId,courseId,{kind:'section',parentId:chapterId,name}),
    addNotion:(domainId,courseId,sectionId,fields)=>writeNotion(domainId,courseId,sectionId,()=>notions.create(domainId,courseId,sectionId,fields)),
    updateNotion:(domainId,courseId,sectionId,notionId,patch)=>writeNotion(domainId,courseId,sectionId,()=>notions.update(domainId,courseId,sectionId,notionId,patch)),
  });
  const s4=config.s4Port!==undefined&&config.s4Mode!==undefined&&config.s4Mode!=='off'?makeS4Client(config.s4Port,config.s4Mode):undefined;
  // E9-US07: a revision question from an annotation, written by S3 (model when enabled, fixed template otherwise).
  const annotationQuestion=config.s3Port===undefined?undefined:makeLoopbackS3OpenQuestionTransport(config.s3OpenQuestionModelEnabled===true
    ?{port:config.s3Port,deadlineMs:14_000,mode:'model'}:{port:config.s3Port,deadlineMs:8_000});
  const criticalAnnotations=makeCriticalAnnotations(await makeAnnotationStore(config.dataDir),{
    ...(s4?{client:s4}:{}),
    readBody:req=>bodyBuffer(req,8*1024,()=>new ApiError(413,'ANNOTATION_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
    readNotion:async({domainId,courseId,sectionId,notionId})=>{
      const context=await readNotionContext(domainId,courseId,sectionId,notionId);
      return {domain:context.domain,course:context.course,title:context.notion.title||context.notion.name,text:notionTutorText(context.notion)};
    },
    readBookPart:async(sourceId,partId)=>{
      const snapshot=await store.preparedSnapshot(sourceId);
      const part=bookPartPrepared(snapshot.prepared,partId);
      if(!part)throw new ApiError(404,'BOOK_PART_NOT_FOUND','Ce chapitre n’existe plus dans ce livre.');
      return {book:snapshot.source.title||snapshot.source.filename,chapter:part.title,preparedVersion:snapshot.preparedVersion,
        blocks:(part.prepared.blocks??[]).filter(block=>block.text.trim()).map(block=>({blockId:block.blockId,text:block.text,
          ...(block.sourceRef?.page?{page:block.sourceRef.page}:{})}))};
    },
    ...(annotationQuestion?{makeQuestion:async(annotation,signal)=>{
      const support=[annotation.title,'Passage : '+annotation.passage,annotation.explanation,annotation.alternative&&'Approche actuelle : '+annotation.alternative,
        annotation.comparison&&'Ce qui reste vrai : '+annotation.comparison.stillTrue+'\nCe qui change : '+annotation.comparison.changed].filter(Boolean).join('\n\n');
      const name=annotation.title.replace(/[\r\n]+/gu,' ').slice(0,250);
      const result=await annotationQuestion.generate({notionId:annotation.target.kind==='notion'?annotation.target.notionId:annotation.id,notionName:name,support},signal);
      return {prompt:result.prompt,answer:(annotation.alternative??annotation.explanation).slice(0,2000)};
    }}:{}),
  });
  const notionTutor=makeNotionTutor({
    port:config.s3TutorModelEnabled===true?config.s3Port:undefined,
    readBody:req=>bodyBuffer(req,128*1024,()=>new ApiError(413,'TUTOR_REQUEST_TOO_LARGE','La conversation dépasse la taille maximale.')),
    readContext:readNotionContext,
  });
  const progress=makeProgress({domains,courses,structure:courseStructure,notions,reading:readingMarks,assessments:()=>revision.sessions.listAssessmentEntries(),bossVictories:()=>bossVictories.list()});
  // E8: notions of a course with their mastery, the known context S4 compares its findings with.
  const courseKnown=async(domainId:string,courseId:string):Promise<KnownNotion[]>=>{
    const report=await progress.course(domainId,courseId);
    const states=new Map(report.notions.map(row=>[row.notionId,row.mastery.state]));
    const found:KnownNotion[]=[];
    for(const section of report.sections){
      let listed:Awaited<ReturnType<typeof notions.list>>;
      try{listed=await notions.list(domainId,courseId,section.sectionId);}
      catch(error){if(error instanceof ApiError&&error.status===404)continue;throw error;}
      for(const notion of listed)found.push({domainId,courseId,sectionId:section.sectionId,notionId:notion.id,name:notion.title||notion.name,
        course:report.courseName,text:notionTutorText(notion),state:states.get(notion.id)??null});
    }
    return found;
  };
  const enrichments=makeEnrichments(await makeAdditionStore(config.dataDir),{
    ...(s4?{client:s4}:{}),
    readBody:req=>bodyBuffer(req,8*1024,()=>new ApiError(413,'ENRICHMENT_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
    readTarget:async target=>{
      const domain=await domains.get(target.domainId);
      if(target.kind==='domain'){
        // Up to 30 notions taken in turn from each course, so every course of the domain is represented.
        const lists=[];
        for(const course of await courses.list(target.domainId))lists.push(await courseKnown(target.domainId,course.id));
        const known:KnownNotion[]=[];
        for(let at=0;known.length<30&&lists.some(list=>at<list.length);at++)for(const list of lists)if(list[at]&&known.length<30)known.push(list[at]!);
        return {domain:domain.name,title:domain.name,known};
      }
      const course=await courses.get(target.domainId,target.courseId);
      const all=await courseKnown(target.domainId,target.courseId);
      if(target.kind==='course')return {domain:domain.name,level:course.level,title:course.name,known:all.slice(0,30)};
      const notion=await notions.get(target.domainId,target.courseId,target.sectionId,target.notionId);
      // The notion first, then its section, then the rest of the course.
      const known=[...all.filter(item=>item.notionId===notion.id),...all.filter(item=>item.sectionId===target.sectionId&&item.notionId!==notion.id),
        ...all.filter(item=>item.sectionId!==target.sectionId)].slice(0,30);
      return {domain:domain.name,level:course.level,title:notion.title||notion.name,text:notionTutorText(notion),known};
    },
    readNotion:place=>notions.get(place.domainId,place.courseId,place.sectionId,place.notionId),
    locateNotion:async place=>{
      try{await notions.get(place.domainId,place.courseId,place.sectionId,place.notionId);return place;}
      catch(error){if(!(error instanceof ApiError&&error.status===404))throw error;}
      // A notion keeps its id when it moves to another section of its course.
      let nodes:Awaited<ReturnType<typeof courseStructure.list>>;
      try{nodes=await courseStructure.list(place.domainId,place.courseId);}
      catch(error){if(error instanceof ApiError&&error.status===404)return null;throw error;}
      for(const section of nodes.filter(node=>node.kind==='section')){
        try{if((await notions.list(place.domainId,place.courseId,section.id)).some(notion=>notion.id===place.notionId))return {...place,sectionId:section.id};}
        catch(error){if(!(error instanceof ApiError&&error.status===404))throw error;}
      }
      return null;
    },
    removeNotion:(place,expectedRevision)=>notions.remove(place.domainId,place.courseId,place.sectionId,place.notionId,expectedRevision),
    writeNotion:(place,change)=>notions.update(place.domainId,place.courseId,place.sectionId,place.notionId,change),
    createNotion:(section,name)=>notions.create(section.domainId,section.courseId,section.sectionId,{name}),
    tags:()=>tags,
    ...(annotationQuestion?{makeQuestion:async(addition,signal)=>{
      const place=addition.integration??(addition.target.kind==='notion'?addition.target:undefined);
      return annotationQuestion.generate({notionId:place?.notionId??addition.id,notionName:addition.title.replace(/[\r\n]+/gu,' ').slice(0,250),
        support:[addition.title,addition.content,'Pourquoi c’est utile : '+addition.reason].join('\n\n')},signal);
    }}:{}),
  });
  const enrichmentSchedules=makeEnrichmentSchedules(await makeScheduleStore(config.dataDir),{
    ...(s4?{run:enrichments.run}:{}),
    readBody:req=>bodyBuffer(req,8*1024,()=>new ApiError(413,'SCHEDULE_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.')),
  });
  const shop=makeShop({store:()=>makeShopStore(config.dataDir),counts:async()=>(await progress.xp()).rules,
    readBody:req=>bodyBuffer(req,1024,()=>new ApiError(413,'SHOP_REQUEST_TOO_LARGE','La demande dépasse la taille maximale.'))});
  const activity=makeLocalActivity({domains,courses,structure:courseStructure,notions,notes:learningNotes,reading:readingMarks,revisions:revision.sessions,sources:store});
  async function requireAttachmentTarget(target: AttachmentTarget) {
    if (target.kind === 'course') {
      const course = (await courses.list(target.domainId)).find(item => item.id === target.id);
      if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
      return course;
    }
    if (target.kind === 'notion') return notions.get(target.domainId, target.courseId, target.sectionId, target.id);
    const node = (await courseStructure.list(target.domainId, target.courseId)).find(
      item => item.id === target.id && item.kind === target.kind,
    );
    if (!node) throw new ApiError(404, 'ATTACHMENT_TARGET_NOT_FOUND', 'Cet élément n’existe plus dans ce cours.');
    return node;
  }
  const attachments = await makeSourceAttachmentStore(config.dataDir, {
    requireSource: id => store.get(id),
    requireTarget: requireAttachmentTarget,
    preparedReferences: (id, ids) => store.preparedReferences(id, ids),
  });
  const notionMoves = await makeNotionMoves(config.dataDir, {
    sections: (domainId, courseId) => courseStructure.list(domainId, courseId),
    notions, links: notionLinks, attachments, notes: learningNotes, reading: readingMarks,
    structure: courseStructure, sectionFiles: notions, structureAttachments: attachments,
    courses, courseFiles: courseStructure,
    // `tags` is created just below; a deletion only runs once requests are served.
    cleanup: { links: notionLinks, attachments, tags: { dropRemoved: removed => tags.dropRemoved(removed) } },
    library: { domains, courses, structure: courseStructure },
    courseTags: { relocateCourseScope: (courseId, from, to) => tags.relocateCourseScope(courseId, from, to) },
    // `tags` is created just below; journals are only replayed after that (see the recover call).
    tags: { notionTagsOutside: (notionId, to) => tags.notionTagsOutside(notionId, to), tagsOutside: targets => tags.tagsOutside(targets) },
  });
  const tags = await makeTagStore(config.dataDir, async target => {
    if (target.kind === 'domain') return await domains.get(target.id);
    if (target.kind === 'course') {
      const course = (await courses.list(target.domainId)).find(item => item.id === target.id);
      if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
      return course;
    }
    if (target.kind === 'notion') return await notions.get(target.domainId, target.courseId, target.sectionId, target.id);
    const node = (await courseStructure.list(target.domainId, target.courseId)).find(
      item => item.id === target.id && item.kind === target.kind,
    );
    if (!node) throw new ApiError(404, 'TAG_TARGET_NOT_FOUND', 'Cet élément n’existe pas dans ce cours.');
    return node;
  }, { domains, courses, structure: courseStructure, notions });
  // Finish a move interrupted by a crash before serving requests (once the tag store,
  // which a course move rescopes, exists). On failure the journal is kept, affected requests
  // get a retryable 503 and each of them retries the replay; unrelated routes keep working.
  await notionMoves.recover().catch(() => {
    console.error('Knowledge : un déplacement de notion interrompu reste à finaliser.');
  });
  const maxPdfBytes = config.maxPdfBytes ?? defaultPdfSize;
  const s1TimeoutMs = config.s1TimeoutMs ?? 60_000;
  // S1 gives Whisper up to five minutes per audio or video file.
  const s1MediaTimeoutMs = config.s1MediaTimeoutMs ?? 330_000;
  const jobs = new Map<string, Promise<Source>>();
  let uploads = 0, mediaUploads = 0;
  const mediaJobs = new Set<string>();

  async function prepare(source: Source, preserveUnreadable = false) {
    const current = jobs.get(source.id);
    if (current) return await current;
    if (jobs.size >= 2)
      throw new ApiError(503, 'PREPARATION_BUSY', 'Deux préparations sont déjà en cours. Tu peux réessayer.');
    const job = prepareSource(store, source, config.s1Port, isMediaKind(source.kind) ? s1MediaTimeoutMs : s1TimeoutMs, config.resolveWebHost)
      .then(next => preserveUnreadable && next.status === 'error'
        ? { ...next, error: 'La relance S1 a échoué. ' + (next.kind === undefined || next.kind === 'pdf' ? 'Le PDF' : 'L’original') + ' et le résultat antérieur illisible sont conservés.' }
        : store.save(next))
      .finally(() => jobs.delete(source.id));
    jobs.set(source.id, job);
    if (isMediaKind(source.kind)) {
      mediaJobs.add(source.id);
      void job.catch(() => undefined).finally(() => mediaJobs.delete(source.id));
    }
    return await job;
  }

  async function dispatch(req: IncomingMessage, res: ServerResponse) {
    // When rejecting an unread request, still close the connection without unhandled stream errors.
    req.on('error', () => {});
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    let release: (() => void) | undefined;

    try {
      const expectedPort = req.socket.localPort;
      const host = req.headers.host;
      const origin = req.headers.origin;
      const allowedHosts = ['127.0.0.1:' + expectedPort, 'localhost:' + expectedPort];
      const origins = new Set([...allowedHosts, '127.0.0.1:' + config.webPort, 'localhost:' + config.webPort].map(host => 'http://' + host));
      if (!host || !allowedHosts.includes(host) || (origin !== undefined && !origins.has(origin)) ||
        req.headers['sec-fetch-site'] === 'cross-site' || req.headers.forwarded || req.headers['x-forwarded-host'])
        throw new ApiError(403, 'ORIGIN_DENIED', 'Cette API est réservée au pilote local.');

      const notionMove=/^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/([a-f0-9-]{36})\/move$/u.exec(req.url??'');
      if(notionMove&&req.method==='POST'){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le déplacement au format JSON.');
        const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'NOTION_MOVE_TOO_LARGE','La commande de déplacement est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_NOTION_MOVE','Le JSON du déplacement est invalide.');}
        sendJson(res,200,await notionMoves.move(notionMove[1]!,notionMove[2]!,notionMove[3]!,notionMove[4]!,input));
        return;
      }
      const notionDelete=/^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/([a-f0-9-]{36})$/u.exec(req.url??'');
      if(notionDelete&&req.method==='DELETE'){
        // Before `admit`: the deletion takes the move gate exclusively, as a move does.
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie la confirmation de suppression au format JSON.');
        const bytes=await bodyBuffer(req,1024,()=>new ApiError(413,'NOTION_DELETE_TOO_LARGE','La commande de suppression est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_NOTION_DELETE','Le JSON de la suppression est invalide.');}
        sendJson(res,200,await notionMoves.deleteNotion(notionDelete[1]!,notionDelete[2]!,notionDelete[3]!,notionDelete[4]!,input));
        return;
      }
      // E1-US08: parent deletions, before `admit` like moves (they take the move gate exclusively).
      const elementDelete=/^\/api\/domains\/([a-f0-9-]{36})(?:\/courses\/([a-f0-9-]{36})(\/structure\/delete)?)?$/u.exec(req.url??'');
      if(elementDelete&&((req.method==='DELETE'&&!elementDelete[3])||(req.method==='POST'&&elementDelete[3]))){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie la confirmation de suppression au format JSON.');
        const bytes=await bodyBuffer(req,1024,()=>new ApiError(413,'DELETE_TOO_LARGE','La commande de suppression est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_DELETE','Le JSON de la suppression est invalide.');}
        const [,domainId,courseId,structure]=elementDelete;
        sendJson(res,200,structure?await notionMoves.deleteStructure(domainId!,courseId!,input)
          :courseId?await notionMoves.deleteCourse(domainId!,courseId,input):await notionMoves.deleteDomain(domainId!,input));
        return;
      }
      const structureMove=/^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/structure\/move-to-course$/u.exec(req.url??'');
      if(structureMove&&req.method==='POST'){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le déplacement au format JSON.');
        const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'STRUCTURE_MOVE_TOO_LARGE','La commande de déplacement est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_STRUCTURE_MOVE','Le JSON du déplacement est invalide.');}
        sendJson(res,200,await notionMoves.moveStructure(structureMove[1]!,structureMove[2]!,input));
        return;
      }
      const courseMove=/^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/move-to-domain$/u.exec(req.url??'');
      if(courseMove&&req.method==='POST'){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le déplacement au format JSON.');
        const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'COURSE_MOVE_TOO_LARGE','La commande de déplacement est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_COURSE_MOVE','Le JSON du déplacement est invalide.');}
        sendJson(res,200,await notionMoves.moveCourse(courseMove[1]!,courseMove[2]!,input));
        return;
      }
      // Reads and writes keyed by a notion's section wait while a move runs, and get a retryable 503 while an
      // unfinished move affecting them cannot be replayed (see notion-moves.ts). Other routes are not gated.
      if(isSectionKeyedRequest(req.url??''))release=await notionMoves.admit(req.url??'');

      if(req.method==='GET'&&(req.url==='/api/progress/fragile'||req.url?.startsWith('/api/progress/fragile?'))){
        const params=new URLSearchParams(req.url.split('?',2)[1]??'');
        const keys=[...params.keys()];
        if(keys.some(key=>key!=='domainId'&&key!=='courseId')||new Set(keys).size!==keys.length)
          throw new ApiError(400,'INVALID_PROGRESS_SCOPE','Choisis un domaine ou un cours de ta bibliothèque.');
        sendJson(res,200,await progress.fragile({domainId:params.get('domainId')??undefined,courseId:params.get('courseId')??undefined}));
        return;
      }
      if(req.method==='GET'&&(req.url==='/api/progress/xp'||req.url?.startsWith('/api/progress/xp?'))){
        if(req.url!=='/api/progress/xp')throw new ApiError(400,'INVALID_PROGRESS_SCOPE','Les points d’expérience portent sur toute la bibliothèque, sans paramètre.');
        sendJson(res,200,await progress.xp());return;
      }
      if(req.method==='GET'&&(req.url==='/api/progress/map'||req.url?.startsWith('/api/progress/map?'))){
        if(req.url!=='/api/progress/map')throw new ApiError(400,'INVALID_PROGRESS_SCOPE','La carte de progression porte sur toute la bibliothèque, sans paramètre.');
        sendJson(res,200,await progress.map());return;
      }
      const progressMatch=/^\/api\/domains\/([^/?]+)(?:\/courses\/([^/?]+))?\/progress$/.exec(req.url??'');
      if(progressMatch&&req.method==='GET'){
        sendJson(res,200,progressMatch[2]?await progress.course(progressMatch[1]!,progressMatch[2]):await progress.domain(progressMatch[1]!));
        return;
      }
      if(req.method==='GET'&&req.url==='/api/local-activity/courses'){sendJson(res,200,{courses:await activity.catalog()});return;}
      if(req.method==='GET'&&(req.url==='/api/local-activity'||req.url?.startsWith('/api/local-activity?'))){
        const params=new URLSearchParams(req.url.split('?',2)[1]??'');
        const domainId=params.get('domainId'),courseId=params.get('courseId');
        const keys=[...params.keys()];
        if(keys.length!==0&&(keys.length!==2||!domainId||!courseId))
          throw new ApiError(400,'INVALID_ACTIVITY_SCOPE','Choisis un seul cours de ta bibliothèque.');
        sendJson(res,200,await activity.read(domainId&&courseId?{domainId,courseId}:null));
        return;
      }
      if(req.url==='/api/backup'&&req.method==='GET'){
        // E15-US5. Closing the page while the archive is being written stops the work and leaves nothing behind.
        const gone=new AbortController();
        res.once('close',()=>gone.abort());
        const backup=await openTemporaryBackup(config.dataDir,gone.signal).catch((error:unknown)=>{
          throw error instanceof BackupError?new ApiError(409,'BACKUP_UNAVAILABLE',error.message):error;
        });
        try{
          res.writeHead(200,{'content-type':'application/gzip','content-length':(await backup.stat()).size,
            'content-disposition':'attachment; filename="'+backupName()+'"'});
          await pipeline(backup.createReadStream({autoClose:false}),res);
        }finally{await backup.close();}
        return;
      }
      if(req.url==='/api/local-workspace'&&(req.method==='GET'||req.method==='PATCH')){
        if(req.method==='GET'){sendJson(res,200,{workspace:await localWorkspace.get(),defaultName:defaultWorkspaceName});return;}
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les paramètres au format JSON.');
        const bytes=await bodyBuffer(req,1024,()=>new ApiError(413,'WORKSPACE_TOO_LARGE','Le nom de l’espace dépasse la limite.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_WORKSPACE','Le JSON de l’espace est invalide.');}
        sendJson(res,200,{workspace:await localWorkspace.save(input),defaultName:defaultWorkspaceName});return;
      }

      if(req.url==='/api/learning-preferences'&&(req.method==='GET'||req.method==='PATCH')){
        if(req.method==='GET'){sendJson(res,200,{preferences:await learningPreferences.get()});return;}
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les préférences au format JSON.');
        const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'PREFERENCES_TOO_LARGE','La commande de préférences est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_PREFERENCES','Le JSON des préférences est invalide.');}
        sendJson(res,200,{preferences:await learningPreferences.patch(input)});
        return;
      }
      const bookMatch=/^\/api\/sources\/([a-f0-9-]{36})\/book-study$/u.exec(req.url??'');
      if(bookMatch&&(req.method==='GET'||req.method==='PATCH')){
        const id=bookMatch[1]!;
        if(req.method==='GET'){sendJson(res,200,{book:await bookStudy.read(id)});return;}
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les données de lecture au format JSON.');
        const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'BOOK_STUDY_COMMAND_TOO_LARGE','La commande de lecture est trop longue.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_BOOK_STUDY','Le JSON de lecture est invalide.');}
        sendJson(res,200,{book:await bookStudy.update(id,input)});
        return;
      }
      const visualDraft=await revisionVisualOcr(req,res);
      if(visualDraft){sendJson(res,200,visualDraft);return;}
      const visualFeedback=await revisionVisualFeedback(req,res);
      if(visualFeedback){sendJson(res,200,visualFeedback);return;}
      const enrichment=await notionEnrichment(req,res,()=>{release?.();release=undefined;});
      if(enrichment){sendJson(res,200,enrichment);return;}
      const chapterWritten=await chapterWriting(req,res);
      if(chapterWritten){sendJson(res,200,chapterWritten);return;}
      const annotationResult=await criticalAnnotations(req,res,()=>{release?.();release=undefined;});
      if(annotationResult){sendJson(res,200,annotationResult);return;}
      const scheduleResult=await enrichmentSchedules(req,res);
      if(scheduleResult){sendJson(res,200,scheduleResult);return;}
      const enrichmentResult=await enrichments(req,res,()=>{release?.();release=undefined;});
      if(enrichmentResult){sendJson(res,200,enrichmentResult);return;}
      const tutor=await notionTutor(req,res,()=>{release?.();release=undefined;});
      if(tutor){sendJson(res,200,tutor);return;}
      const shopResult=await shop(req);
      if(shopResult){sendJson(res,200,shopResult);return;}
      const boss=await chapterBoss(req,res,()=>{release?.();release=undefined;});
      if(boss){sendJson(res,200,boss);return;}
      const answerFeedback=await revisionAnswerFeedback(req,res);
      if(answerFeedback){sendJson(res,200,answerFeedback);return;}
      const practiceFeedback=await practiceAnswerFeedback(req,res);
      if(practiceFeedback){sendJson(res,200,practiceFeedback);return;}
      if (await revision.handle(req, res)) return;
      if (await handleNotionLinkRequest(req, res, notionLinks)) return;
      if (await handleTagRequest(req, res, tags, async request => {
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations du tag au format JSON.');
        const bytes = await bodyBuffer(request, 32 * 1024, () =>
          new ApiError(413, 'TAG_BODY_TOO_LARGE', 'Les informations du tag dépassent la taille maximale.'));
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
        catch { throw new ApiError(400, 'INVALID_TAG_FIELDS', 'Les informations du tag ne sont pas un JSON valide.'); }
      })) return;
      const noteScope=learningNoteScope(req.url??'');
      if(noteScope&&(req.method==='GET'||req.method==='PATCH')){
        const {domainId,courseId,sectionId,notionId}=noteScope;
        if(notionId&&sectionId)await notions.get(domainId,courseId,sectionId,notionId);
        else if(sectionId){
          if(!(await courseStructure.list(domainId,courseId)).some(node=>node.kind==='section'&&node.id===sectionId))
            throw new ApiError(404,'SECTION_NOT_FOUND','Cette section n’existe plus dans ce cours.');
        }else if(!(await courses.list(domainId)).some(course=>course.id===courseId))
          throw new ApiError(404,'COURSE_NOT_FOUND','Ce cours n’existe plus dans ce domaine.');
        if(req.method==='GET'){sendJson(res,200,{note:await learningNotes.read(noteScope)});return;}
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie la note au format JSON.');
        const bytes=await bodyBuffer(req,150*1024,()=>new ApiError(413,'LEARNING_NOTE_TOO_LARGE','La note personnelle dépasse la limite.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_LEARNING_NOTE','Le JSON de la note personnelle est invalide.');}
        sendJson(res,200,{note:await learningNotes.save(noteScope,input)});
        return;
      }
      const evidenceMatch= /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/([a-f0-9-]{36})\/(learning-evidence|reading-mark|revision-attempts)$/.exec(req.url ?? '');
      if (evidenceMatch && (((evidenceMatch[5] === 'learning-evidence' || evidenceMatch[5] === 'revision-attempts') && req.method === 'GET') ||
        (evidenceMatch[5] === 'reading-mark' && req.method === 'PATCH'))) {
        const domainId=evidenceMatch[1]!, courseId=evidenceMatch[2]!, sectionId=evidenceMatch[3]!, notionId=evidenceMatch[4]!;
        // Authoritative membership: the notion must currently belong to this section of this course in this domain.
        const notion=await notions.get(domainId,courseId,sectionId,notionId);
        if(req.method==='PATCH'){
          if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
            throw new ApiError(415,'JSON_REQUIRED','Envoie le marquage de lecture au format JSON.');
          const bytes=await bodyBuffer(req,1024,()=>new ApiError(413,'READING_MARK_TOO_LARGE','La commande de lecture est trop longue.'));
          let input:unknown;
          try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{throw new ApiError(400,'INVALID_READING_MARK','Le JSON du marquage de lecture est invalide.');}
          // Membership is re-checked inside the write queue, right before the mark is persisted.
          const reading=await readingMarks.set({courseId,notionId:notion.id},input,()=>notions.get(domainId,courseId,sectionId,notionId));
          sendJson(res,200,{courseId,notionId:notion.id,reading});
          return;
        }
        const course=(await courses.list(domainId)).find(item=>item.id===courseId);
        if(!course)throw new ApiError(404,'COURSE_NOT_FOUND','Ce cours n’existe plus dans ce domaine.');
        if(evidenceMatch[5]==='revision-attempts'){
          sendJson(res,200,{courseId,notionId:notion.id,...await revision.sessions.notionAssessmentHistory(notion.id)});
          return;
        }
        const {planning:evidence,assessments}=await revision.sessions.learningSnapshot();
        const reading=await readingMarks.read({courseId:course.id,notionId:notion.id});
        sendJson(res,200,buildLearningEvidence({courseId:course.id,notionId:notion.id,targetLevel:course.level},evidence,reading,assessments));
        return;
      }
      if (await handleNotionRequest(req, res, notions)) return;
      if (await handleCourseStructureRequest(req, res, courseStructure)) return;
      if (await handleS3CoursePlanRequest(req, res)) return;
      if (await handleCourseRequest(req, res, courses)) return;
      if (await handleDomainRequest(req, res, domains)) return;
      const target = req.url ?? '';
      if (req.method === 'GET' && target === '/api/health') {
        sendJson(res, 200, { status: 'ok' });
        return;
      }
      if (target === '/api/source-attachments' || target.startsWith('/api/source-attachments?')) {
        const query = new URLSearchParams(target.split('?', 2)[1] ?? '');
        if (req.method === 'GET') {
          if (query.size === 1 && query.has('sourceId')) {
            const sourceId = query.get('sourceId')!;
            const result = await attachments.listBySource(sourceId, undefined, async target => {
              // Only a proven absence hides an attachment; any other failure keeps it listed, as before E1-US08.
              try { await requireAttachmentTarget(target); return true; }
              catch (error) { return !(error instanceof ApiError && error.status === 404); }
            });
            await store.get(sourceId);
            sendJson(res, 200, result);
            return;
          }
          if (new Set(query.keys()).size !== query.size)
            throw new ApiError(400, 'INVALID_ATTACHMENT_TARGET', 'Les paramètres de la cible sont invalides.');
          const element = parseAttachmentTarget(Object.fromEntries(query));
          await requireAttachmentTarget(element);
          sendJson(res, 200, await attachments.listByTarget(element));
          return;
        }
        if (req.method === 'POST' && target === '/api/source-attachments') {
          if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
            throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le rattachement au format JSON.');
          const bytes = await bodyBuffer(req, 8 * 1024, () =>
            new ApiError(413, 'ATTACHMENT_BODY_TOO_LARGE', 'Le rattachement dépasse la taille maximale.'));
          let input: unknown;
          try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
          catch { throw new ApiError(400, 'INVALID_ATTACHMENT_FIELDS', 'Le rattachement ne contient pas un JSON valide.'); }
          sendJson(res, 201, await attachments.attach(input));
          return;
        }
      }
      if (req.method === 'GET' && target === '/api/sources') {
        sendJson(res, 200, await store.list());
        return;
      }
      if (req.method === 'POST' && (target === '/api/sources' || target === '/api/sources/text' || target === '/api/sources/docx' || target === '/api/sources/image' || target === '/api/sources/web' || target === '/api/sources/media')) {
        if (uploads >= 2 || jobs.size >= 2)
          throw new ApiError(503, 'UPLOAD_BUSY', 'Deux imports sont déjà en cours. Tu peux réessayer.');
        // A transcription can take minutes: keep the second slot free for other imports.
        if (target === '/api/sources/media' && (mediaUploads > 0 || mediaJobs.size > 0))
          throw new ApiError(503, 'UPLOAD_BUSY', 'Une transcription audio ou vidéo est déjà en cours. Tu peux réessayer dans quelques minutes.');
        uploads++;
        const isMediaUpload = target === '/api/sources/media';
        if (isMediaUpload) mediaUploads++;
        try {
          let source: Source;
          if (target === '/api/sources/text') {
            const { bytes, context, title } = await readPastedText(req);
            source = await store.create('source.txt', context, bytes, { kind: 'text', title });
          } else if (target === '/api/sources/web') {
            const { url, context } = await readWebPage(req);
            source = await store.create(url, context, Buffer.from(url, 'utf8'), { kind: 'web' });
          } else {
            const kind = target.endsWith('/docx') ? 'docx' : target.endsWith('/image')?'image':target.endsWith('/media')?'media':'pdf';
            const { filename, context, bytes } = await readUpload(req, kind==='image'?Math.min(maxPdfBytes,answerPhotoMaxBytes):maxPdfBytes, kind);
            source = await store.create(filename, context, bytes, kind === 'media' ? { kind: mediaKind(filename)! } : kind !== 'pdf' ? { kind } : {});
          }
          // Keep the accepted PDF even if other retries fill the preparation slots meanwhile.
          const saved = jobs.size < 2 ? await prepare(source) : source;
          sendJson(res, 201, { source: saved });
        } finally {
          uploads--;
          if (isMediaUpload) mediaUploads--;
        }
        return;
      }
      const qualificationMatch = /^\/api\/sources\/([a-f0-9-]{36})\/qualified-notions(?:\/(adopt|decision|compare))?$/.exec(target);
      if (req.method === 'POST' && qualificationMatch) {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le cours au format JSON.');
        const bytes = await bodyBuffer(req, 2048, () =>
          new ApiError(413, 'QUALIFICATION_TOO_LARGE', 'Les paramètres dépassent la taille maximale.'));
        let input: unknown;
        try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch { throw new ApiError(400, 'INVALID_QUALIFICATION_SCOPE', 'Le JSON du cours est invalide.'); }
        if (qualificationMatch[2] === 'adopt') {
          const result = await detectedNotionActions.adopt(qualificationMatch[1]!, input);
          sendJson(res, result.replayed ? 200 : 201, result);
        } else if (qualificationMatch[2] === 'decision') {
          sendJson(res, 200, await detectedNotionActions.decide(qualificationMatch[1]!, input));
        } else if (qualificationMatch[2] === 'compare') {
          const result = await compareSelectedCourses(qualificationMatch[1]!, input, qualifiedNotions, async sourceId => {
            const { analysis } = await semanticAnalysis.readConcepts(sourceId);
            if (!analysis) return undefined;
            const { preparedVersion } = await store.preparedReferences(sourceId, []);
            return { analysisRevision: qualificationAnalysisRevision(analysis), preparedVersion };
          });
          sendJson(res, 200, result);
        } else sendJson(res, 200, await qualifiedNotions(qualificationMatch[1]!, input));
        return;
      }
      // E11-US12 and E11-US13: the chapter's candidate notions set against the learner's observed mastery. Read-only.
      const knownMatch = /^\/api\/sources\/([a-f0-9-]+)\/book-parts\/([a-z]+-\d{1,6})\/known-notions$/.exec(target);
      if (knownMatch && req.method === 'GET') {
        const state = await semanticAnalysis.readPartConcepts(knownMatch[1]!, knownMatch[2]!);
        const analysis = 'analysis' in state ? state.analysis : null;
        if (!analysis) {
          sendJson(res, 200, { model: 'book-known-notions-v1', status: 'concepts_required', canGenerate: state.canGenerate === true,
            ...(state.reason ? { reason: state.reason } : {}) });
          return;
        }
        sendJson(res, 200, { status: 'ready', generatedAt: analysis.generatedAt, ...classifyBookNotions(analysis, await progress.libraryNotions()) });
        return;
      }
      // E11-US11: chapters to work on, from the notions already detected in each chapter (cached S2 results only, no
      // new S2 call) set against observed mastery. A chapter without detected notions is not judged.
      const targetsMatch = /^\/api\/sources\/([a-f0-9-]{36})\/book-targets$/.exec(target);
      if (targetsMatch && req.method === 'GET') {
        const { reason, parts: cached } = await semanticAnalysis.readAllPartConcepts(targetsMatch[1]!);
        const library = await progress.libraryNotions();
        // A detection that found no notion says nothing about the chapter either: it is not judged.
        const parts = cached.map(({ partId, title, analysis }) => {
          if (!analysis?.candidates.length) return { partId, title, analysed: false as const };
          const { summary } = classifyBookNotions(analysis, library);
          return { partId, title, analysed: true as const, summary,
            recommended: summary.absent + summary.fragile + summary.notStarted + summary.learning > 0 };
        });
        sendJson(res, 200, { model: 'book-targets-v1', ...(reason ? { reason } : {}),
          rule: 'Un chapitre est proposé s’il contient au moins une notion inconnue, fragile, jamais travaillée ou en cours d’apprentissage. Un chapitre sans notion détectée n’est pas jugé.', parts });
        return;
      }
      // E11-US04 and E11-US06: summary and candidate notions of one part (chapter) of a book.
      const partMatch = /^\/api\/sources\/([a-f0-9-]+)\/book-parts\/([a-z]+-\d{1,6})\/(summary|concept-candidates)$/.exec(target);
      if (partMatch && (req.method === 'GET' || req.method === 'POST')) {
        const [, id, partId, capability] = partMatch;
        if (req.method === 'GET') {
          sendJson(res, 200, capability === 'summary' ? await semanticAnalysis.readPartSummary(id!, partId!) : await semanticAnalysis.readPartConcepts(id!, partId!));
          return;
        }
        const body = await readS2Options(req);
        sendJson(res, 200, capability === 'summary' ? await semanticAnalysis.generatePartSummary(id!, partId!, body) : await semanticAnalysis.generatePartConcepts(id!, partId!, body));
        return;
      }
      const analysisMatch = /^\/api\/sources\/([a-f0-9-]+)\/(summary|concept-candidates)$/.exec(target);
      if (analysisMatch) {
        const [, id, capability] = analysisMatch;
        if (req.method === 'GET') {
          sendJson(res, 200, capability === 'summary'
            ? await semanticAnalysis.readSummary(id!)
            : await semanticAnalysis.readConcepts(id!));
          return;
        }
        if (req.method === 'POST') {
          const body = await readS2Options(req);
          sendJson(res, 200, capability === 'summary'
            ? await semanticAnalysis.generateSummary(id!, body)
            : await semanticAnalysis.generateConcepts(id!, body));
          return;
        }
      }
      const match = /^\/api\/sources\/([a-f0-9-]+)(?:\/(original|prepare|citation))?$/.exec(target);
      if (match) {
        const [, id, action] = match;
        if (!action && req.method === 'GET') {
          sendJson(res, 200, { source: await store.get(id!) });
          return;
        }
        if (action === 'citation' && req.method === 'GET') {
          sendJson(res, 200, await store.getVersioned(id!));
          return;
        }
        if (action === 'prepare' && req.method === 'POST') {
          if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
            throw new ApiError(400, 'UNEXPECTED_BODY', 'Relance la préparation sans envoyer de fichier.');
          let source: Source;
          let preserveUnreadable = false;
          try { source = await store.get(id!); }
          catch (error) {
            if (!(error instanceof ApiError) || error.code !== 'SOURCE_UNREADABLE') throw error;
            // A damaged preparation can be rebuilt if the metadata and the original survive.
            source = await store.metadata(id!);
            preserveUnreadable = true;
          }
          sendJson(res, 200, { source: await prepare(source, preserveUnreadable) });
          return;
        }
        if (action === 'original' && req.method === 'GET') {
          const source = await store.metadata(id!);
          const file = await store.file(source);
          try {
            const size = (await file.stat()).size;
            if (isMediaKind(source.kind)) {
              // E2-US11: players seek with byte ranges; serve one range at a time.
              const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
              let start = 0, end = size - 1;
              if (range && (range[1] || range[2])) {
                if (range[1]) { start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1; }
                else { start = Math.max(0, size - Number(range[2])); }
                if (range[1] && range[2] && Number(range[2]) < start) { start = 0; end = size - 1; range[1] = range[2] = ''; }
                else if (!Number.isSafeInteger(start) || start >= size) {
                  res.writeHead(416, { 'content-range': 'bytes */' + size });
                  res.end();
                  return;
                }
              }
              res.writeHead(range && (range[1] || range[2]) ? 206 : 200, {
                'content-type': mediaMime(source.filename)!, 'content-length': end - start + 1, 'accept-ranges': 'bytes',
                ...(range && (range[1] || range[2]) ? { 'content-range': 'bytes ' + start + '-' + end + '/' + size } : {}),
                'content-disposition': 'inline; filename="source.' + source.filename.split('.').pop()!.toLowerCase() + '"',
                'content-security-policy': "default-src 'none'; script-src 'none'; object-src 'none'",
                'x-content-type-options': 'nosniff',
              });
              await pipeline(file.createReadStream({ autoClose: false, start, end }), res);
              return;
            }
            const isText = source.kind === 'text' || source.kind === 'web';
            const isDocx = source.kind === 'docx';
            const imageType=source.kind==='image'?imageMime(source.filename):null;
            const defaultName = source.kind === 'web' ? 'page-web.txt' : isText ? 'source.txt' : isDocx ? (isLegacyWord(source.filename) ? 'source.doc' : 'source.docx') : imageType==='image/png'?'source.png':imageType?'source.jpg':'source.pdf';
            const name = encodeURIComponent(source.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
            res.writeHead(200, {
              'content-type': isText ? 'text/plain; charset=utf-8' : isDocx ? wordMime(source.filename) : imageType??'application/pdf', 'content-length': size,
              'content-disposition': [isDocx ? 'attachment' : 'inline', 'filename="' + defaultName + '"', ...(source.kind === 'web' ? [] : ["filename*=UTF-8''" + name])].join('; '),
              'content-security-policy': "default-src 'none'; script-src 'none'; object-src 'none'",
              'x-content-type-options':'nosniff',
            });
            await pipeline(file.createReadStream({ autoClose: false }), res);
          } finally {
            await file.close();
          }
          return;
        }
      }
      throw new ApiError(404, 'NOT_FOUND', 'Cette route n’existe pas.');
    } catch (error: unknown) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      res.setHeader('connection', 'close');
      const detail = error instanceof ApiError ? error :
        new ApiError(500, 'INTERNAL_ERROR', 'Une erreur est survenue pendant le traitement local.');
      sendJson(res, detail.status, { error: { code: detail.code, message: detail.message } });
    } finally {
      release?.();
    }
  }

  void removeAbandonedBackups();
  const app = Fastify({
    exposeHeadRoutes: false,
    // Preserve the defaults of the previous Node 24 HTTP server.
    requestTimeout: 300_000,
    keepAliveTimeout: 5_000,
    http: { headersTimeout: 60_000, maxHeaderSize: 16 * 1024 },
    routerOptions: {
      defaultRoute(req, res) { void dispatch(req, res); },
      onBadUrl(_path, req, res) { void dispatch(req, res); },
    },
  });

  app.addHook('onClose', async () => { await persistence.close(); });
  if(config.enrichmentScheduleEveryMs&&enrichmentSchedules.enabled){
    const stop=new AbortController();
    const timer=setInterval(()=>void enrichmentSchedules.tick(stop.signal).catch(()=>{}),config.enrichmentScheduleEveryMs);
    timer.unref();
    app.addHook('onClose',async()=>{clearInterval(timer);stop.abort();});
  }
  // makeApi exposes the raw node:http server for compatibility with the pilot.
  // Closing that server directly must release PostgreSQL connections too.
  app.server.once('close', () => {
    void persistence.close().catch(() => {
      // Do not leak driver messages or connection details through diagnostics.
      console.error('Knowledge : échec de la fermeture de la persistance après l\'arrêt HTTP.');
    });
  });

  await app.register(openapiGlue, {
    specification: fileURLToPath(new URL('./openapi/api.openapi.yaml', import.meta.url)),
    operationResolver: () => async (request, reply) => {
      reply.hijack();
      await dispatch(request.raw, reply.raw);
    },
  });

    return app;
  } catch (error) {
    await persistence.close();
    throw error;
  }
}

/** Preserve the node:http Server interface used by the current tests and acceptance runner. */
export async function makeApi(config: ApiConfig) {
  const app = await buildApi(config);
  await app.ready();
  return app.server;
}
