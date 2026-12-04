import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

import { ApiError, type Source } from './model.ts';
import { makeSourceStore } from './storage.ts';
import { prepareSource } from './s1.ts';

const headerSlack = 64 * 1024;
const defaultPdfSize = 25 * 1024 * 1024;
const contextLimit = 2000;
const tooLarge = () => new ApiError(413, 'PDF_TOO_LARGE', 'Le PDF dépasse la taille maximale autorisée.');

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const serialized = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(serialized) });
  res.end(serialized);
}

async function bodyBuffer(req: IncomingMessage, limit: number): Promise<Buffer> {
  const rawLength = req.headers['content-length'];
  if (rawLength !== undefined && (!/^\d+$/.test(rawLength) || Number(rawLength) > limit)) throw tooLarge();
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
        reject(tooLarge());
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

async function readUpload(req: IncomingMessage, maxPdfBytes: number) {
  const type = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data(?:;|$)/i.test(type) || type.length > 200)
    throw new ApiError(415, 'MULTIPART_REQUIRED', 'Envoie le PDF avec un formulaire multipart.');
  const body = await bodyBuffer(req, maxPdfBytes + headerSlack);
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
    throw new ApiError(400, 'PDF_REQUIRED', 'Sélectionne un fichier PDF.');
  if (file.size > maxPdfBytes) throw tooLarge();
  const filename = file.name.normalize('NFC');
  if (!/\.pdf$/i.test(filename) || Buffer.byteLength(filename) > 180 || /[\u0000-\u001f\u007f/\\]/.test(filename) ||
    !['application/pdf', 'application/octet-stream', ''].includes(file.type))
    throw new ApiError(415, 'INVALID_PDF', 'Le fichier doit être un PDF avec un nom de fichier simple.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = Buffer.from(bytes.subarray(0, 9)).toString('ascii');
  const tail = Buffer.from(bytes.subarray(-4096)).toString('latin1');
  if (!/^%PDF-[12]\.\d[\r\n]/.test(header) || !/%%EOF[\x00\t\n\f\r ]*$/.test(tail))
    throw new ApiError(415, 'INVALID_PDF', 'La signature ou la fin du PDF est invalide.');
  return { filename, context: (context ?? '').trim(), bytes };
}

export type ApiConfig = {
  dataDir: string;
  s1Port: number;
  webPort: number;
  maxPdfBytes?: number;
  s1TimeoutMs?: number;
};

export async function makeApi(config: ApiConfig) {
  const store = await makeSourceStore(config.dataDir);
  const maxPdfBytes = config.maxPdfBytes ?? defaultPdfSize;
  const s1TimeoutMs = config.s1TimeoutMs ?? 60_000;
  const jobs = new Map<string, Promise<Source>>();
  let uploads = 0;

  async function prepare(source: Source, preserveUnreadable = false) {
    const current = jobs.get(source.id);
    if (current) return await current;
    if (jobs.size >= 2)
      throw new ApiError(503, 'PREPARATION_BUSY', 'Deux préparations sont déjà en cours. Tu peux réessayer.');
    const job = prepareSource(store, source, config.s1Port, s1TimeoutMs)
      .then(next => preserveUnreadable && next.status === 'error'
        ? { ...next, error: 'La relance S1 a échoué. Le PDF et le résultat antérieur illisible sont conservés.' }
        : store.save(next))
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

      const target = req.url ?? '';
      if (req.method === 'GET' && target === '/api/health') {
        sendJson(res, 200, { status: 'ok' });
        return;
      }
      if (req.method === 'GET' && target === '/api/sources') {
        sendJson(res, 200, await store.list());
        return;
      }
      if (req.method === 'POST' && target === '/api/sources') {
        if (uploads >= 2 || jobs.size >= 2)
          throw new ApiError(503, 'UPLOAD_BUSY', 'Deux imports sont déjà en cours. Tu peux réessayer.');
        uploads++;
        try {
          const { filename, context, bytes } = await readUpload(req, maxPdfBytes);
          const source = await store.create(filename, context, bytes);
          // Keep the accepted PDF even if other retries fill the preparation slots meanwhile.
          const saved = jobs.size < 2 ? await prepare(source) : source;
          sendJson(res, 201, { source: saved });
        } finally {
          uploads--;
        }
        return;
      }
      const match = /^\/api\/sources\/([a-f0-9-]+)(?:\/(original|prepare))?$/.exec(target);
      if (match) {
        const [, id, action] = match;
        if (!action && req.method === 'GET') {
          sendJson(res, 200, { source: await store.get(id!) });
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
          const file = await store.file(source.id);
          try {
            const size = (await file.stat()).size;
            const name = encodeURIComponent(source.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
            res.writeHead(200, {
              'content-type': 'application/pdf', 'content-length': size,
              'content-disposition': "inline; filename=\"source.pdf\"; filename*=UTF-8''" + name,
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
      sendJson(res, detail.status, { error: { code: detail.code, message: detail.message } });
    });
  });
}
