/**
 * Loopback client of S4 (Research & Critique API, naovich/s4-research-critique-api). S4 searches the web, qualifies
 * the sources and critiques or classifies what they bring. Knowledge keeps every decision: S4 only proposes. Each
 * answer is re-checked here, since S4 relays text from web pages and from a language model.
 */
export type S4Mode = 'mock' | 'llm';
export type S4SourceType = 'official' | 'documentation' | 'article' | 'forum' | 'video' | 'other';
export type S4Source = {
  url: string; domain: string; title?: string; excerpt?: string; publishedAt?: string; dateKnown: boolean;
  sourceType: S4SourceType; reliabilityHint: number; freshnessHint: number | null; relevance: number;
};
export type S4CritiqueKind = 'obsolete' | 'outdated_practice' | 'contradiction' | 'nuance';
export type S4Comparison = { stillTrue: string; changed: string; context: string };
export type S4CritiqueFinding = {
  kind: S4CritiqueKind; decision: 'annotate' | 'replace' | 'ignore'; title: string; passage: string; content: string;
  reason: string; alternative?: string; comparison?: S4Comparison; confidence: number; lowConfidence: boolean;
  evidence: Array<{ url: string; quote: string }>; sources: S4Source[];
};
export type S4Decision = 'add' | 'ignore' | 'already_known' | 'replace' | 'annotate' | 'deepen';
export type S4EnrichmentFinding = {
  decision: S4Decision; title: string; content: string; reason: string; confidence: number; lowConfidence: boolean;
  relatedKnownIds: string[]; sources: S4Source[];
};
export type S4Intent = 'deepen' | 'check_freshness' | 'find_updates' | 'detect_contradictions';
export type S4Filters = { after?: string; language?: string; allowedDomains?: string[]; deniedDomains?: string[]; maxResults?: number };
export type S4Context = { domain?: string; volatility?: 'fast' | 'normal' | 'slow'; level?: string; goal?: string };

export type S4ErrorCode = 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_RESPONSE' | 'NOT_CONFIGURED' | 'REFUSED';
export class S4Error extends Error {
  readonly code: S4ErrorCode;
  constructor(code: S4ErrorCode) {
    super(code);
    this.code = code;
  }
}

const responseLimit = 1024 * 1024;
const sourceTypes: readonly S4SourceType[] = ['official', 'documentation', 'article', 'forum', 'video', 'other'];
const critiqueKinds: readonly S4CritiqueKind[] = ['obsolete', 'outdated_practice', 'contradiction', 'nuance'];
const decisions: readonly S4Decision[] = ['add', 'ignore', 'already_known', 'replace', 'annotate', 'deepen'];
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** Trims and caps a model or web text; control characters become spaces. */
export function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ').trim();
  if (!text) return undefined;
  const cut = text.slice(0, max);
  return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut;
}
const unit = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? Math.round(value * 100) / 100 : undefined;
/** Only plain web links without credentials are kept. */
export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function readS4Source(value: unknown): S4Source | undefined {
  if (!record(value)) return undefined;
  const url = safeUrl(value.url), domain = cleanText(value.domain, 253);
  const sourceType = sourceTypes.find(type => type === value.sourceType);
  const reliabilityHint = unit(value.reliabilityHint), relevance = unit(value.relevance);
  const freshnessHint = value.freshnessHint === null ? null : unit(value.freshnessHint);
  if (!url || !domain || !sourceType || reliabilityHint === undefined || relevance === undefined || freshnessHint === undefined) return undefined;
  const publishedAt = typeof value.publishedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value.publishedAt) ? value.publishedAt : undefined;
  const title = cleanText(value.title, 300), excerpt = cleanText(value.excerpt, 600);
  return { url, domain, ...(title ? { title } : {}), ...(excerpt ? { excerpt } : {}), ...(publishedAt ? { publishedAt } : {}),
    dateKnown: publishedAt !== undefined, sourceType, reliabilityHint, freshnessHint: publishedAt ? freshnessHint : null, relevance };
}

function sources(value: unknown): S4Source[] {
  return Array.isArray(value) ? value.slice(0, 10).map(readS4Source).filter((source): source is S4Source => !!source) : [];
}

export function readCritiqueFinding(value: unknown): S4CritiqueFinding | undefined {
  if (!record(value)) return undefined;
  const kind = critiqueKinds.find(item => item === value.kind);
  const decision = (['annotate', 'replace', 'ignore'] as const).find(item => item === value.decision);
  const title = cleanText(value.title, 200), passage = cleanText(value.passage, 2000), content = cleanText(value.content, 3000);
  const reason = cleanText(value.reason, 2000), confidence = unit(value.confidence), alternative = cleanText(value.alternative, 2000);
  const found = sources(value.sources);
  const evidence = Array.isArray(value.evidence) ? value.evidence.slice(0, 10).flatMap(item => {
    if (!record(item)) return [];
    const url = safeUrl(item.url), quote = cleanText(item.quote, 600);
    return url && quote && found.some(source => source.url === url) ? [{ url, quote }] : [];
  }) : [];
  if (!kind || !decision || !title || !passage || !content || !reason || confidence === undefined || !found.length) return undefined;
  let comparison: S4Comparison | undefined;
  if (record(value.comparison)) {
    const stillTrue = cleanText(value.comparison.stillTrue, 1500), changed = cleanText(value.comparison.changed, 1500), context = cleanText(value.comparison.context, 1500);
    if (stillTrue && changed && context) comparison = { stillTrue, changed, context };
  }
  return { kind, decision, title, passage, content, reason, ...(alternative ? { alternative } : {}), ...(comparison ? { comparison } : {}),
    confidence, lowConfidence: confidence < 0.5, evidence, sources: found };
}

export function readEnrichmentFinding(value: unknown): S4EnrichmentFinding | undefined {
  if (!record(value)) return undefined;
  const decision = decisions.find(item => item === value.decision);
  const title = cleanText(value.title, 200), content = cleanText(value.content, 3000), reason = cleanText(value.reason, 2000);
  const confidence = unit(value.confidence), found = sources(value.sources);
  const relatedKnownIds = Array.isArray(value.relatedKnownIds)
    ? [...new Set(value.relatedKnownIds.filter((id): id is string => typeof id === 'string' && id.length <= 200))].slice(0, 30) : [];
  if (!decision || !title || !content || !reason || confidence === undefined || !found.length) return undefined;
  return { decision, title, content, reason, confidence, lowConfidence: confidence < 0.5, relatedKnownIds, sources: found };
}

async function readJson(response: Response, deadline: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new S4Error('INVALID_RESPONSE');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      let part: Awaited<ReturnType<typeof reader.read>>;
      try { part = await reader.read(); }
      catch { throw new S4Error(deadline.aborted ? 'TIMEOUT' : 'UNAVAILABLE'); }
      if (part.done) break;
      size += part.value.byteLength;
      if (size > responseLimit) { await reader.cancel(); throw new S4Error('INVALID_RESPONSE'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown; }
  catch { throw new S4Error('INVALID_RESPONSE'); }
}

/** S4 states its limits in English; the known ones are shown to the learner in French, any other one as received. */
export function frenchLimit(text: string) {
  const rules: Array<[RegExp, (count: string, extra?: string) => string]> = [
    [/^(\d+) off-topic result\(s\) were discarded\.$/u, n => n + ' résultat(s) hors sujet écarté(s).'],
    [/^(\d+) result\(s\) outside the domain filters were discarded\.$/u, n => n + ' résultat(s) hors des sites autorisés écarté(s).'],
    [/^(\d+) result\(s\) published before (\d{4}-\d{2}-\d{2}) were discarded\.$/u, (n, day) => n + ' résultat(s) publié(s) avant le ' + day + ' écarté(s).'],
    [/^(\d+) source\(s\) have no known publication date\.$/u, n => n + ' source(s) sans date de publication connue.'],
    [/^The search returned no usable source\.$/u, () => 'La recherche n’a renvoyé aucune source exploitable.'],
  ];
  for (const [pattern, write] of rules) { const match = pattern.exec(text); if (match) return write(match[1]!, match[2]); }
  return text;
}

export type S4Client = {
  mode: S4Mode;
  critique(body: { target: { text: string; topic?: string }; intent: 'check_freshness' | 'detect_contradictions'; filters?: S4Filters; context?: S4Context },
    signal: AbortSignal): Promise<{ findings: S4CritiqueFinding[]; consultedSources: S4Source[]; limits: string[]; dropped: number; cut: number }>;
  propose(body: { target: { text?: string; topic?: string }; intent: S4Intent; filters?: S4Filters; context?: S4Context;
    knownContext?: Array<{ id: string; title?: string; text: string }> }, signal: AbortSignal):
    Promise<{ findings: S4EnrichmentFinding[]; consultedSources: S4Source[]; limits: string[]; dropped: number; cut: number }>;
};

/** `deadlineMs` covers the whole call: S4 itself gives the model up to 120 s. */
export function makeS4Client(port: number, mode: S4Mode, deadlineMs = 150_000): S4Client {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new RangeError('Invalid S4 loopback port.');
  async function post(path: string, body: unknown, signal: AbortSignal) {
    const time = AbortSignal.timeout(deadlineMs);
    let response: Response;
    try {
      response = await fetch('http://127.0.0.1:' + port + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, time]), body: JSON.stringify(body),
        headers: { accept: 'application/json', 'content-type': 'application/json', 'x-execution-mode': mode },
      });
    } catch { throw new S4Error(time.aborted ? 'TIMEOUT' : 'UNAVAILABLE'); }
    if (response.status === 503) throw new S4Error('NOT_CONFIGURED');
    if (response.status === 400) throw new S4Error('REFUSED');
    if (!response.ok) throw new S4Error('UNAVAILABLE');
    const value = await readJson(response, time);
    if (!record(value) || !Array.isArray(value.findings) || !Array.isArray(value.limits)) throw new S4Error('INVALID_RESPONSE');
    return value;
  }
  /** Findings refused by validation (`dropped`) are told apart from those past the 20-finding cap (`cut`). */
  const counts = (all: unknown[], kept: number) => ({ dropped: Math.min(all.length, 20) - kept, cut: Math.max(0, all.length - 20) });
  const limits = (value: Record<string, unknown>) => (value.limits as unknown[]).slice(0, 10).flatMap(item => { const text = cleanText(item, 300); return text ? [frenchLimit(text)] : []; });
  return {
    mode,
    async critique(body, signal) {
      const value = await post('/v1/critique/analyze', body, signal);
      const findings = (value.findings as unknown[]).slice(0, 20).map(readCritiqueFinding).filter((item): item is S4CritiqueFinding => !!item);
      return { findings, consultedSources: sources(value.consultedSources), limits: limits(value), ...counts(value.findings as unknown[], findings.length) };
    },
    async propose(body, signal) {
      const value = await post('/v1/enrichment/propose', body, signal);
      const findings = (value.findings as unknown[]).slice(0, 20).map(readEnrichmentFinding).filter((item): item is S4EnrichmentFinding => !!item);
      return { findings, consultedSources: sources(value.consultedSources), limits: limits(value), ...counts(value.findings as unknown[], findings.length) };
    },
  };
}
