import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

import { ApiError, docxMime, type Source } from './model.ts';
import { handleReadingStatusRequest, makeReadingStatus } from './reading-status.ts';
import { handleDataExport,makeDataExport } from './data-export.ts';
import { handleActivityHistory, makeActivityHistory } from './activity-history.ts';
import { handleDashboardRequest, makeDashboard } from './dashboard.ts';
import { handleWorkspaceRequest, makeWorkspaceStore } from './workspace.ts';
import { handleLearningActivityRequest, makeLearningActivityStore } from './learning-activity.ts';
import { makeBookStore } from './book.ts';
import { handleBookCriticalAnnotations, makeBookCriticalAnnotationStore } from './book-critical-annotations.ts';
import { handleBookManualStudy, makeBookManualStudyStore } from './book-manual-study.ts';
import { makeSourceStore } from './storage.ts';
import { handleDomainRequest, makeDomainStore } from './domains.ts';
import { handleCourseRequest, makeCourseStore } from './courses.ts';
import { handleCourseStructureRequest, makeCourseStructureStore } from './course-structure.ts';
import { handleNotionRequest, makeNotionStore } from './notions.ts';
import { makeRelationEvidenceStore } from './relation-evidence.ts';
import { makeTypedRelationStore } from './typed-relations.ts';
import { handleNotionLinkRequest, makeNotionLinkStore } from './notion-links.ts';
import { handlePrerequisitePath } from './prerequisite-path.ts';
import { handleTypedNotionMapRequest } from './typed-notion-map.ts';
import { handleNotionMapRequest } from './notion-map.ts';
import { handleTagRequest, makeTagStore } from './tags.ts';
import { tagCatalog } from './tag-catalog.ts';
import { attachPreparationVersionToSource,handleSourceAttachmentRequest,makeSourceAttachmentStore } from './source-attachments.ts';
import { buildLibraryTree, handleLibraryTreeRequest } from './library-tree.ts';
import { makeLibraryMovePreviewHandler } from './library-move-preview-http.ts';
import { createLibraryStructuralClock } from './library-structural-clock.ts';
import { handleCriticalAnnotations,makeCriticalAnnotationStore } from './critical-annotations.ts';
import { handleStudyNoteRequest, makeStudyNoteStore } from './study-notes.ts';
import { handleStudyReviewRequest, makeStudyReviewStore } from './study-reviews.ts';
import { prepareSource } from './s1.ts';
import { makeBookSummaryStore } from './book-summaries.ts';
import { decorateBookSummary, makeBookSummaryFeedbackStore, readPassageSummaryVersion } from './book-summary-feedback.ts';
import { makeSummaryStore } from './summaries.ts';
import { attachFeedbackVersion, makeSummaryFeedbackStore, makeSummarySourceReservations } from './summary-feedback.ts';
import { makeS2RequestGuard,S2TemporarilyLimited } from './s2-request-guard.ts';
import { makeConceptCandidateStore } from './concept-candidates.ts';
import { makeConceptAnalysisFeedbackStore } from './concept-analysis-feedback.ts';
import { imageUploadLimit, sniffImage } from './image.ts';
import { isDocxContainer } from './docx.ts';
import { isMediaKind, isMp4Video, isPcmWave, mediaFormat, type MediaKind } from './local-media.ts';

const headerSlack = 64 * 1024;
const defaultPdfSize = 25 * 1024 * 1024;
const defaultMediaSize = 25 * 1024 * 1024;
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

async function readUpload(req: IncomingMessage, maxBytes: number, kind: 'pdf' | 'docx' | 'image' | MediaKind) {
  const media = isMediaKind(kind) ? mediaFormat[kind] : null;
  const limitError = media ? () => new ApiError(413, 'MEDIA_TOO_LARGE', 'Le média dépasse la taille maximale autorisée (25 Mio par défaut).') :
    kind === 'pdf' ? tooLarge : kind === 'image' ? () => new ApiError(413, 'IMAGE_TOO_LARGE', 'L’image dépasse 8 Mio.') : () => new ApiError(413, 'DOCX_TOO_LARGE', 'Le fichier Word dépasse la taille maximale autorisée.');
  const invalid = () => media ? new ApiError(415, 'INVALID_MEDIA', kind === 'audio'
    ? 'Choisis un fichier .wav PCM valide, avec des données audio.'
    : 'Choisis un fichier .mp4 valide et autonome, avec une piste vidéo.') :
    kind === 'pdf' ? new ApiError(415, 'INVALID_PDF', 'Le fichier doit être un PDF avec un nom de fichier simple.') :
    kind === 'image' ? new ApiError(415, 'INVALID_IMAGE', 'Choisis une image PNG ou JPEG valide, de 16 mégapixels maximum (8 192 pixels par côté).') :
    new ApiError(415, 'INVALID_DOCX', 'Choisis un document Word .docx valide. Les anciens fichiers .doc doivent être convertis en .docx.');
  const type = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data(?:;|$)/i.test(type) || type.length > 200)
    throw new ApiError(415, 'MULTIPART_REQUIRED', 'Envoie le fichier avec un formulaire multipart.');
  const body = await bodyBuffer(req, maxBytes + headerSlack, limitError);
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
  if (typeof file === 'string' || !file || !file.size)
    throw new ApiError(400, media ? 'MEDIA_REQUIRED' : kind === 'pdf' ? 'PDF_REQUIRED' : kind === 'image' ? 'IMAGE_REQUIRED' : 'DOCX_REQUIRED', 'Sélectionne un fichier non vide.');
  if (file.size > maxBytes) throw limitError();
  const filename = file.name.normalize('NFC');
  if (Buffer.byteLength(filename) > 180 || !filename.isWellFormed() || /[\u0000-\u001f\u007f/\\]/.test(filename)) throw invalid();
  if (kind === 'image') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = await sniffImage(bytes);
    if (!mimeType || !(mimeType === 'image/png' ? /\.png$/i : /\.jpe?g$/i).test(filename) ||
      ![mimeType, 'application/octet-stream', ''].includes(file.type)) throw invalid();
    return { filename, context: (context ?? '').trim(), bytes, mimeType };
  }
  const extension = media ? media.extension : kind;
  const mimeTypes = media ? media.declared : [kind === 'pdf' ? 'application/pdf' : docxMime];
  if (!filename.toLowerCase().endsWith('.' + extension) ||
      ![...mimeTypes, 'application/octet-stream', ''].includes(file.type)) throw invalid();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (media) {
    const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (!(kind === 'audio' ? isPcmWave(file) : isMp4Video(file))) throw invalid();
    return { filename, context: (context ?? '').trim(), bytes };
  }
  if (kind === 'docx') {
    if (!isDocxContainer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) throw invalid();
    return { filename, context: (context ?? '').trim(), bytes };
  }
  const header = Buffer.from(bytes.subarray(0, 9)).toString('ascii');
  const tail = Buffer.from(bytes.subarray(-4096)).toString('latin1');
  if (!/^%PDF-[12]\.\d[\r\n]/.test(header) || !/%%EOF[\x00\t\n\f\r ]*$/.test(tail))
    throw new ApiError(415, 'INVALID_PDF', 'La signature ou la fin du PDF est invalide.');
  return { filename, context: (context ?? '').trim(), bytes };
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

export type ApiConfig = {
  dataDir: string;
  s1Port: number;
  webPort: number;
  maxPdfBytes?: number;
  maxMediaBytes?: number;
  s1TimeoutMs?: number;
  s2Port?: number;
  s2Mode?: 'mock' | 'llm';
  s2TimeoutMs?: number;
};

export async function makeApi(config: ApiConfig) {
  const store = await makeSourceStore(config.dataDir);
  const books = await makeBookStore(config.dataDir, store);
  const bookCriticalAnnotations = await makeBookCriticalAnnotationStore(config.dataDir, books);
  const bookManualStudy = await makeBookManualStudyStore(config.dataDir, books);
  const summaryOptions={port:config.s2Port,mode:config.s2Mode,timeoutMs:config.s2TimeoutMs,guard:makeS2RequestGuard()};
  const summaries = await makeSummaryStore(config.dataDir, store, summaryOptions);
  const summaryFeedback = await makeSummaryFeedbackStore(config.dataDir, summaries.read, store.metadata);
  const bookSummaries=await makeBookSummaryStore(config.dataDir,books,summaryOptions);
  const bookSummaryFeedback=await makeBookSummaryFeedbackStore(config.dataDir,bookSummaries,books);
  const conceptCandidates = await makeConceptCandidateStore(config.dataDir, store, summaryOptions);
  const conceptAnalysisFeedback=await makeConceptAnalysisFeedbackStore(config.dataDir,conceptCandidates,store);
  const structuralClock = createLibraryStructuralClock();
  const domains = await makeDomainStore(config.dataDir, structuralClock);
  const workspace = await makeWorkspaceStore(config.dataDir, domains.list);
  const courses = await makeCourseStore(config.dataDir, (domainId, budget) => domains.get(domainId, budget), structuralClock);
  const courseStructure = await makeCourseStructureStore(config.dataDir, async (domainId, courseId, budget) => {
    const course = (await courses.list(domainId, budget)).find(item => item.id === courseId);
    if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
    return course;
  }, structuralClock);
  const notions = await makeNotionStore(config.dataDir, async (domainId, courseId, sectionId, budget) => {
    const section = (await courseStructure.list(domainId, courseId, budget)).find(item => item.id === sectionId && item.kind === 'section');
    if (!section) throw new ApiError(404, 'SECTION_NOT_FOUND', 'Cette section n’existe pas dans ce cours.');
    return section;
  }, structuralClock);
  const libraryMovePreview = makeLibraryMovePreviewHandler({
    clock: structuralClock,
    buildTree: (budget) => buildLibraryTree({}, {
      domains: { list: () => domains.list(budget), get: (id) => domains.get(id, budget) },
      courses: { list: (domainId) => courses.list(domainId, budget) },
      structure: { list: (domainId, courseId) => courseStructure.list(domainId, courseId, budget) },
      notions: { list: (domainId, courseId, sectionId) => notions.list(domainId, courseId, sectionId, budget) },
    }),
  });
  const notionLinks = await makeNotionLinkStore(config.dataDir, { domains, courses, structure: courseStructure, notions });
  const studyReviews = await makeStudyReviewStore(config.dataDir, async input => {
    const notion = await notionLinks.resolve(input);
    return { notionName:notion.name, domainName:notion.domainName, courseName:notion.courseName, sectionName:notion.sectionName };
  });
  const typedRelations = await makeTypedRelationStore(config.dataDir,notionLinks);
  const criticalAnnotations=await makeCriticalAnnotationStore(config.dataDir,notionLinks);
  const relationEvidence = await makeRelationEvidenceStore(config.dataDir,typedRelations,store);
  const typedMapLibrary={resolve:notionLinks.resolve,mapLibrary:notionLinks.mapLibrary,
    async validateScope(scope:import('./notion-map.ts').NotionMapScope){
      if(scope.courseId)await courses.get(scope.domainId,scope.courseId);
      else if(scope.domainId)await domains.get(scope.domainId);
    }};
  const attachments = await makeSourceAttachmentStore(config.dataDir, { domains, courses, structure: courseStructure, notions, sources: store });
  const learningActivity = await makeLearningActivityStore(config.dataDir, async target => {
    if (target.kind === 'course') return await courses.get(target.domainId, target.courseId);
    return await notions.get(target.domainId, target.courseId, target.sectionId, target.notionId);
  });
  const readingStatus = makeReadingStatus({ courses, notions, activity: learningActivity });
  const dashboard = makeDashboard({
    workspace, activity: learningActivity,
    courseName: async (domainId, courseId) => (await courses.get(domainId, courseId)).name,
    assertNotion: async t => await notions.get(t.domainId, t.courseId, t.sectionId, t.notionId),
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
  }, tagCatalog({ domains, courses, courseStructure, notions }));
  const studyNotes = await makeStudyNoteStore(config.dataDir,{courses,structure:courseStructure,notions});
  const activityHistory=makeActivityHistory({reading:learningActivity,notes:studyNotes,sources:store,reviews:studyReviews});
  const dataExport=makeDataExport({workspace,domains,courses,structure:courseStructure,notions,notes:studyNotes,reading:learningActivity,annotations:criticalAnnotations,reviews:studyReviews,
    books:{dataDir:config.dataDir,study:bookManualStudy,annotations:bookCriticalAnnotations}});
  const maxPdfBytes = config.maxPdfBytes ?? defaultPdfSize;
  const maxMediaBytes = config.maxMediaBytes ?? defaultMediaSize;
  const s1TimeoutMs = config.s1TimeoutMs ?? 60_000;
  const jobs = new Map<string, Promise<Source>>();
  const summaryReservations=makeSummarySourceReservations(id=>jobs.has(id));
  const bookNotionReservations=new Set<string>();
  let uploads = 0;

  async function withBookStudySource<T>(sourceId: string, run: () => Promise<T>): Promise<T> {
    if (jobs.has(sourceId))
      throw new ApiError(409, 'STALE_BOOK_VERSION', 'Une nouvelle préparation de ce livre est en cours. Recharge les passages après sa fin.');
    if (bookNotionReservations.has(sourceId) || bookNotionReservations.size >= 2)
      throw new ApiError(409, 'BOOK_INTEGRATION_BUSY', 'Une modification de livre est déjà en cours. Réessaie ensuite.');
    bookNotionReservations.add(sourceId);
    try { return await run(); }
    finally { bookNotionReservations.delete(sourceId); }
  }

  async function prepare(source: Source) {
    summaryReservations.assertCanPrepare(source.id);
    if(bookNotionReservations.has(source.id))
      throw new ApiError(409,'BOOK_INTEGRATION_BUSY','Une notion est en cours d’intégration depuis ce livre. Réessaie ensuite.');
    const current = jobs.get(source.id);
    if (current) return await current;
    if (jobs.size >= 2)
      throw new ApiError(503, 'PREPARATION_BUSY', 'Deux préparations sont déjà en cours. Tu peux réessayer.');
    const job = prepareSource(store, source, config.s1Port, s1TimeoutMs)
      .then(next => store.save(next))
      .finally(() => jobs.delete(source.id));
    jobs.set(source.id, job);
    return await job;
  }

  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000, maxHeaderSize: 8 * 1024 }, (req, res) => {
    // When rejecting an unread request, still close the connection without unhandled stream errors.
    req.on('error', () => {});
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cross-origin-resource-policy', 'same-origin');

    void (async () => {
      const expectedPort = req.socket.localPort;
      const host = req.headers.host;
      const origin = req.headers.origin;
      const allowedHosts = ['127.0.0.1:' + expectedPort, 'localhost:' + expectedPort];
      const origins = new Set([...allowedHosts, '127.0.0.1:' + config.webPort, 'localhost:' + config.webPort].map(host => 'http://' + host));
      if (!host || !allowedHosts.includes(host) || (origin !== undefined && !origins.has(origin)) ||
        req.headers['sec-fetch-site'] === 'cross-site' || req.headers.forwarded || req.headers['x-forwarded-host'])
        throw new ApiError(403, 'ORIGIN_DENIED', 'Cette API est réservée au pilote local.');

      if (await handleSourceAttachmentRequest(req, res, attachments)) return;
      if (await handleNotionMapRequest(req, res, notionLinks)) return;
      if (await handleTypedNotionMapRequest(req,res,typedRelations,typedMapLibrary)) return;
      if (await handlePrerequisitePath(req,res,{relations:typedRelations,notions:notionLinks})) return;
      if (await libraryMovePreview(req, res)) return;
      if (await handleLibraryTreeRequest(req, res, { domains, courses, structure: courseStructure, notions })) return;
      if (await handleStudyNoteRequest(req,res,studyNotes)) return;
      if (await handleCriticalAnnotations(req,res,criticalAnnotations,async request=>{
        if(!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les informations de l’annotation au format JSON.');
        const bytes=await bodyBuffer(request,32*1024,()=>new ApiError(413,'CRITICAL_ANNOTATION_TOO_LARGE','L’annotation dépasse la taille maximale.'));
        try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;}
        catch{throw new ApiError(400,'INVALID_CRITICAL_ANNOTATION','L’annotation ne contient pas un JSON valide.');}
      })) return;
      if (await handleStudyReviewRequest(req,res,studyReviews,async request=>{
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les choix de révision au format JSON.');
        const cap=/^\/api\/study-reviews\/[a-f0-9-]+\/session$/.test(request.url??'')?12*1024:4096;
        const bytes=await bodyBuffer(request,cap,()=>new ApiError(413,'STUDY_REVIEW_BODY_TOO_LARGE','La demande de révision est trop volumineuse.'));
        try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown; }
        catch { throw new ApiError(400,'INVALID_STUDY_REVIEW','Les choix de révision ne sont pas un JSON valide.'); }
      })) return;
      if (await handleActivityHistory(req,res,activityHistory)) return;
      if (await handleDataExport(req,res,dataExport,async request=>{
        if(!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Demande l’export au format JSON.');
        const bytes=await bodyBuffer(request,1024,()=>new ApiError(413,'DATA_EXPORT_REQUEST_TOO_LARGE','La demande d’export est trop volumineuse.'));
        try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;}
        catch{throw new ApiError(400,'INVALID_DATA_EXPORT_REQUEST','La demande d’export ne contient pas un JSON valide.');}
      })) return;
      if (await handleNotionLinkRequest(req, res, notionLinks)) return;
      const [relationPath,relationQuery]= (req.url??'').split(/\?(.*)/s);
      const evidenceMatch=/^\/api\/typed-relations\/([a-f0-9-]+)\/evidence$/.exec(relationPath!);
      if(evidenceMatch&&(req.method==='GET'||req.method==='POST')){
        if(relationQuery)throw new ApiError(400,'INVALID_RELATION_EVIDENCE','Aucun paramètre de requête ne s’applique ici.');
        const id=evidenceMatch[1]!;
        if(req.method==='GET')sendJson(res,200,await relationEvidence.list(id));
        else{
          if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
            throw new ApiError(415,'JSON_REQUIRED','Envoie les informations de la preuve au format JSON.');
          const bytes=await bodyBuffer(req,4096,()=>new ApiError(413,'RELATION_EVIDENCE_BODY_TOO_LARGE','La preuve dépasse la taille maximale.'));
          let input:unknown;
          try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{throw new ApiError(400,'INVALID_RELATION_EVIDENCE','La preuve ne contient pas un JSON valide.');}
          sendJson(res,201,{evidence:await relationEvidence.create(id,input)});
        }
        return;
      }
      const typedMatch=/^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/sections\/([a-f0-9-]+)\/notions\/([a-f0-9-]+)\/typed-relations(?:\/([a-f0-9-]+))?$/.exec(relationPath!);
      if (typedMatch) {
        const [,domainId,courseId,sectionId,notionId,id]=typedMatch;
        const current={domainId:domainId!,courseId:courseId!,sectionId:sectionId!,notionId:notionId!};
        const params=new URLSearchParams(relationQuery);
        if (req.method==='GET'&&!id) {
          if ([...params.keys()].some(key=>key!=='type')||params.getAll('type').length>1)
            throw new ApiError(400,'INVALID_TYPED_RELATION','Seul un type de relation peut filtrer cette liste.');
          sendJson(res,200,await typedRelations.list(current,params.get('type')??undefined));
          return;
        }
        if ((!id&&req.method==='POST')||(id&&(req.method==='PATCH'||req.method==='DELETE'))) {
          if ([...params.keys()].length)throw new ApiError(400,'INVALID_TYPED_RELATION','Aucun filtre ne s’applique à cette action.');
          if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
            throw new ApiError(415,'JSON_REQUIRED','Envoie les informations de la relation au format JSON.');
          const bytes=await bodyBuffer(req,32*1024,()=>new ApiError(413,'TYPED_RELATION_BODY_TOO_LARGE','La relation dépasse la taille maximale.'));
          let input:unknown;
          try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{throw new ApiError(400,'INVALID_TYPED_RELATION','La relation ne contient pas un JSON valide.');}
          if (req.method==='POST') sendJson(res,201,{relation:await typedRelations.create(current,input)});
          if (req.method==='PATCH') sendJson(res,200,{relation:await typedRelations.update(current,id!,input)});
          if (req.method==='DELETE') sendJson(res,200,await typedRelations.remove(current,id!,input));
          return;
        }
      }
      if (await handleTagRequest(req, res, tags, async request => {
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations du tag au format JSON.');
        const bytes = await bodyBuffer(request, 32 * 1024, () =>
          new ApiError(413, 'TAG_BODY_TOO_LARGE', 'Les informations du tag dépassent la taille maximale.'));
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
        catch { throw new ApiError(400, 'INVALID_TAG_FIELDS', 'Les informations du tag ne sont pas un JSON valide.'); }
      })) return;
      if (await handleReadingStatusRequest(req, res, readingStatus)) return;
      if (await handleNotionRequest(req, res, notions)) return;
      if (await handleCourseStructureRequest(req, res, courseStructure)) return;
      if (await handleCourseRequest(req, res, courses)) return;
      if (await handleDashboardRequest(req, res, dashboard)) return;
      if (await handleWorkspaceRequest(req, res, workspace)) return;
      if (await handleLearningActivityRequest(req, res, learningActivity)) return;
      if (await handleDomainRequest(req, res, domains)) return;
      const target = req.url ?? '';
      if (req.method === 'GET' && target === '/api/health') {
        sendJson(res, 200, { status: 'ok' });
        return;
      }
      if (req.method === 'GET' && target === '/api/sources') {
        sendJson(res, 200, await store.list());
        return;
      }
      if (req.method === 'POST' && (target === '/api/sources' || target === '/api/sources/text' || target === '/api/sources/docx' ||
        target === '/api/sources/audio' || target === '/api/sources/video' || target === '/api/sources/image')) {
        if (uploads >= 2 || jobs.size >= 2)
          throw new ApiError(503, 'UPLOAD_BUSY', 'Deux imports sont déjà en cours. Tu peux réessayer.');
        uploads++;
        try {
          let source: Source;
          if (target === '/api/sources/text') {
            const { bytes, context, title } = await readPastedText(req);
            source = await store.create('source.txt', context, bytes, { kind: 'text', title });
          } else if (target === '/api/sources/image') {
            const { filename, context, bytes, mimeType } = await readUpload(req, imageUploadLimit, 'image');
            source = await store.create(filename, context, bytes, { kind: 'image', mimeType });
          } else {
            const kind = target.endsWith('/docx') ? 'docx' : target.endsWith('/audio') ? 'audio' : target.endsWith('/video') ? 'video' : 'pdf';
            const { filename, context, bytes } = await readUpload(req, isMediaKind(kind) ? maxMediaBytes : maxPdfBytes, kind);
            source = await store.create(filename, context, bytes, kind === 'pdf' ? {} : { kind });
          }
          // Keep the accepted source even if other retries fill the preparation slots meanwhile.
          const saved = jobs.size < 2 ? await prepare(source) : source;
          sendJson(res, 201, { source: attachPreparationVersionToSource(saved) });
        } finally {
          uploads--;
        }
        return;
      }
      const conceptFeedbackMatch=/^\/api\/sources\/([a-f0-9-]+)\/concept-candidates\/feedback$/.exec(target);
      if(conceptFeedbackMatch&&req.method==='POST'){
        const sourceId=conceptFeedbackMatch[1]!;
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le signalement au format JSON.');
        const bytes=await bodyBuffer(req,12*1024,()=>new ApiError(413,'SUMMARY_FEEDBACK_TOO_LARGE','Le signalement dépasse la taille maximale.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_SUMMARY_FEEDBACK','Le signalement ne contient pas un JSON valide.');}
        const feedback=await summaryReservations.run(sourceId,'feedback',()=>conceptAnalysisFeedback.create(sourceId,input));
        sendJson(res,201,{feedback});
        return;
      }
      const conceptsMatch = /^\/api\/sources\/([a-f0-9-]+)\/concept-candidates$/.exec(target);
      if (conceptsMatch && req.method === 'GET') {
        sendJson(res, 200, await conceptCandidates.read(conceptsMatch[1]!));
        return;
      }
      if (conceptsMatch && req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie une demande de notions au format JSON.');
        const body = await bodyBuffer(req, 2048, () =>
          new ApiError(413, 'CONCEPTS_OPTIONS_TOO_LARGE', 'Les options dépassent la taille maximale.'));
        let options: unknown;
        try { options = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
        catch { throw new ApiError(400, 'INVALID_CONCEPTS_OPTIONS', 'La demande de notions n’est pas un JSON valide.'); }
        const sourceId=conceptsMatch[1]!;
        sendJson(res,200,await summaryReservations.run(sourceId,'concepts',()=>conceptCandidates.generate(sourceId,options)));
        return;
      }
      if (await handleBookManualStudy(req, res, bookManualStudy, async request => {
        if (!/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.test(request.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le parcours ciblé au format JSON UTF-8.');
        const bytes = await bodyBuffer(request, 8 * 1024, () =>
          new ApiError(413, 'MANUAL_STUDY_BODY_TOO_LARGE', 'Le parcours ciblé dépasse la taille maximale.'));
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch { throw new ApiError(400, 'INVALID_MANUAL_STUDY', 'Le parcours ciblé n’est pas un JSON valide.'); }
      }, withBookStudySource)) return;
      if (await handleBookCriticalAnnotations(req, res, bookCriticalAnnotations, async request => {
        if (!/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.test(request.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie l’annotation au format JSON UTF-8.');
        const bytes = await bodyBuffer(request, 32 * 1024, () =>
          new ApiError(413, 'BOOK_ANNOTATION_BODY_TOO_LARGE', 'L’annotation dépasse la taille maximale.'));
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch { throw new ApiError(400, 'INVALID_BOOK_CRITICAL_ANNOTATION', 'L’annotation n’est pas un JSON valide.'); }
      }, withBookStudySource)) return;
      const bookNotionMatch=/^\/api\/sources\/([a-f0-9-]+)\/book\/segments\/([a-z0-9]+)\/notions$/.exec(target);
      if(bookNotionMatch&&req.method==='POST'){
        const bad=()=>new ApiError(400,'INVALID_BOOK_NOTION','Choisis un passage, une version et une section, puis donne un nom à la notion.');
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les informations de la notion au format JSON.');
        const bytes=await bodyBuffer(req,32*1024,()=>new ApiError(413,'NOTION_BODY_TOO_LARGE','Le contenu de la notion dépasse la taille maximale.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw bad();}
        if(!input||typeof input!=='object'||Array.isArray(input))throw bad();
        const value=input as Record<string,unknown>;
        const {version,domainId,courseId,sectionId,name,definition}=value;
        if(Object.keys(value).some(key=>!['version','domainId','courseId','sectionId','name','definition'].includes(key))||
          typeof version!=='string'||!/^[a-f0-9]{64}$/.test(version)||typeof domainId!=='string'||typeof courseId!=='string'||
          typeof sectionId!=='string'||typeof name!=='string'||!name.isWellFormed()||
          (definition!==undefined&&(typeof definition!=='string'||!definition.isWellFormed())))throw bad();
        const sourceId=bookNotionMatch[1]!,segmentId=bookNotionMatch[2]!;
        if(jobs.has(sourceId))
          throw new ApiError(409,'STALE_BOOK_VERSION','Une nouvelle préparation de ce livre est en cours. Recharge le passage après sa fin.');
        if(bookNotionReservations.has(sourceId)||bookNotionReservations.size>=2)
          throw new ApiError(409,'BOOK_INTEGRATION_BUSY','Une intégration de notion est déjà en cours. Réessaie ensuite.');
        bookNotionReservations.add(sourceId);
        try{
          const notion=await notions.createFromBook(domainId,courseId,sectionId,
            {name,...(definition!==undefined?{definition}:{})},()=>books.notionOrigin(sourceId,segmentId,version));
          sendJson(res,201,{notion});
        }finally{bookNotionReservations.delete(sourceId);}
        return;
      }
      const passageFeedbackMatch=/^\/api\/sources\/([a-f0-9-]+)\/book\/segments\/([a-z0-9]+)\/summary\/feedback(?:\?(.*))?$/.exec(target);
      if(passageFeedbackMatch&&req.method==='POST'){
        const sourceId=passageFeedbackMatch[1]!,segmentId=passageFeedbackMatch[2]!;
        const preparationVersion=readPassageSummaryVersion(passageFeedbackMatch[3]);
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le signalement au format JSON.');
        const bytes=await bodyBuffer(req,12*1024,()=>new ApiError(413,'SUMMARY_FEEDBACK_TOO_LARGE','Le signalement dépasse la taille maximale.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_SUMMARY_FEEDBACK','Le signalement ne contient pas un JSON valide.');}
        const feedback=await summaryReservations.run(sourceId,'feedback',()=>bookSummaryFeedback.create(sourceId,segmentId,preparationVersion,input));
        sendJson(res,201,{feedback});
        return;
      }
      const bookSummaryMatch=/^\/api\/sources\/([a-f0-9-]+)\/book\/segments\/([a-z0-9]+)\/summary(?:\?(.*))?$/.exec(target);
      if(bookSummaryMatch&&req.method==='GET'){
        const sourceId=bookSummaryMatch[1]!,segmentId=bookSummaryMatch[2]!;
        const version=readPassageSummaryVersion(bookSummaryMatch[3]);
        sendJson(res,200,decorateBookSummary(sourceId,segmentId,await bookSummaries.read(sourceId,segmentId,version)));
        return;
      }
      if(bookSummaryMatch&&req.method==='POST'&&bookSummaryMatch[3]===undefined){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie les options du résumé au format JSON.');
        const bytes=await bodyBuffer(req,2048,()=>new ApiError(413,'SUMMARY_OPTIONS_TOO_LARGE','Les options du résumé dépassent la taille maximale.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_SUMMARY_LENGTH','Les options du résumé ne sont pas un JSON valide.');}
        const sourceId=bookSummaryMatch[1]!,segmentId=bookSummaryMatch[2]!;
        const generated=await summaryReservations.run(sourceId,'summary',()=>bookSummaries.generate(sourceId,segmentId,input));
        sendJson(res,200,decorateBookSummary(sourceId,segmentId,generated));
        return;
      }
      const bookMatch = /^\/api\/sources\/([a-f0-9-]+)\/book(?:\/(progress|segments\/([a-z0-9]+)))?$/.exec(target);
      if (bookMatch && req.method === 'GET' && bookMatch[2] !== 'progress') {
        sendJson(res, 200, bookMatch[3] ? await books.segment(bookMatch[1]!,bookMatch[3]) : await books.read(bookMatch[1]!));
        return;
      }
      if (bookMatch?.[2] === 'progress' && req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie la progression au format JSON.');
        const bytes=await bodyBuffer(req,1024,()=>new ApiError(413,'BOOK_PROGRESS_TOO_LARGE','La progression dépasse la taille maximale.'));
        let input:unknown;
        try { input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
        catch { throw new ApiError(400,'INVALID_BOOK_PROGRESS','La progression ne contient pas un JSON valide.'); }
        sendJson(res,200,await books.mark(bookMatch[1]!,input));
        return;
      }
      const feedbackMatch=/^\/api\/sources\/([a-f0-9-]+)\/summary\/feedback$/.exec(target);
      if(feedbackMatch&&req.method==='POST'){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))
          throw new ApiError(415,'JSON_REQUIRED','Envoie le signalement au format JSON.');
        const bytes=await bodyBuffer(req,12*1024,()=>new ApiError(413,'SUMMARY_FEEDBACK_TOO_LARGE','Le signalement dépasse la taille maximale.'));
        let input:unknown;
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{throw new ApiError(400,'INVALID_SUMMARY_FEEDBACK','Le signalement ne contient pas un JSON valide.');}
        const id=feedbackMatch[1]!;
        sendJson(res,201,{feedback:await summaryReservations.run(id,'feedback',()=>summaryFeedback.create(id,input))});
        return;
      }
      const summaryMatch = /^\/api\/sources\/([a-f0-9-]+)\/summary$/.exec(target);
      if (summaryMatch && req.method === 'GET') {
        sendJson(res, 200, attachFeedbackVersion(summaryMatch[1]!,await summaries.read(summaryMatch[1]!)));
        return;
      }
      if (summaryMatch && req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
          throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les options du résumé au format JSON.');
        const body = await bodyBuffer(req, 2048, () =>
          new ApiError(413, 'SUMMARY_OPTIONS_TOO_LARGE', 'Les options du résumé dépassent la taille maximale.'));
        let options: unknown;
        try { options = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
        catch { throw new ApiError(400, 'INVALID_SUMMARY_LENGTH', 'Les options du résumé ne sont pas un JSON valide.'); }
        const id=summaryMatch[1]!;
        const result=await summaryReservations.run(id,'summary',()=>summaries.generate(id,options));
        sendJson(res,200,attachFeedbackVersion(id,result));
        return;
      }
      const match = /^\/api\/sources\/([a-f0-9-]+)(?:\/(original|prepare))?$/.exec(target);
      if (match) {
        const [, id, action] = match;
        if (!action && req.method === 'GET') {
          sendJson(res, 200, { source: attachPreparationVersionToSource(await store.get(id!)) });
          return;
        }
        if (action === 'prepare' && req.method === 'POST') {
          if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
            throw new ApiError(400, 'UNEXPECTED_BODY', 'Relance la préparation sans envoyer de fichier.');
          let source: Source;
          try { source = await store.get(id!); }
          catch (error) {
            if (!(error instanceof ApiError) || error.code !== 'SOURCE_UNREADABLE') throw error;
            // A damaged preparation can be rebuilt if the metadata and the original survive.
            source = await store.metadata(id!);
          }
          sendJson(res, 200, { source: attachPreparationVersionToSource(await prepare(source)) });
          return;
        }
        if (action === 'original' && req.method === 'GET') {
          const source = await store.metadata(id!);
          const file = await store.file(source);
          try {
            const size = (await file.stat()).size;
            const isText = source.kind === 'text';
            const isDocx = source.kind === 'docx';
            const media = isMediaKind(source.kind) ? mediaFormat[source.kind] : null;
            const defaultName = media ? 'source.' + media.extension : isText ? 'source.txt' : isDocx ? 'source.docx' : source.kind === 'image' ? (source.mimeType === 'image/png' ? 'source.png' : 'source.jpg') : 'source.pdf';
            const name = encodeURIComponent(source.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
            res.writeHead(200, {
              'content-type': media?.mime ?? (isText ? 'text/plain; charset=utf-8' : isDocx ? docxMime : source.mimeType ?? 'application/pdf'), 'content-length': size,
              'content-disposition': [isDocx || media ? 'attachment' : 'inline', 'filename="' + defaultName + '"', "filename*=UTF-8''" + name].join('; '),
              'content-security-policy': "default-src 'none'; script-src 'none'; object-src 'none'",
            });
            await pipeline(file.createReadStream({ autoClose: false }), res);
          } finally {
            await file.close();
          }
          return;
        }
      }
      throw new ApiError(404, 'NOT_FOUND', 'Cette route n’existe pas.');
    })().catch((error: unknown) => {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      res.setHeader('connection', 'close');
      const detail = error instanceof ApiError ? error :
        new ApiError(500, 'INTERNAL_ERROR', 'Une erreur est survenue pendant le traitement local.');
      if (detail instanceof S2TemporarilyLimited) res.setHeader('retry-after', String(detail.retryAfterSeconds));
      sendJson(res, detail.status, { error: { code: detail.code, message: detail.message } });
    });
  });
}
