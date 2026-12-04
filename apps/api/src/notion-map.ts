import type { IncomingMessage, ServerResponse } from 'node:http';

import { ApiError } from './model.ts';
import type { NotionLinkStore, NotionRef, NotionTarget } from './notion-links.ts';

export type NotionMapScope =
  | { domainId?: undefined; courseId?: undefined; sectionId?: undefined; notionId?: undefined }
  | { domainId: string; courseId?: undefined; sectionId?: undefined; notionId?: undefined }
  | { domainId: string; courseId: string; sectionId?: undefined; notionId?: undefined }
  | NotionRef;
export type NotionMapNode = Omit<NotionTarget, 'sources'>;
export type NotionMapEdge = { id: string; a: string; b: string };
export type NotionMap = { nodes: NotionMapNode[]; edges: NotionMapEdge[]; truncated: boolean };

const maxNodes = 100;
const maxEdges = 250;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields = ['domainId', 'courseId', 'sectionId', 'notionId'];
const invalid = () => new ApiError(400, 'INVALID_NOTION_MAP_SCOPE', 'Choisis un domaine, un cours ou une notion dans son contexte.');

function readScope(url: string): NotionMapScope {
  const values = new URLSearchParams(url.slice('/api/notion-map'.length));
  const seen = new Set<string>();
  for (const [field, value] of values) {
    if (!fields.includes(field) || seen.has(field) || !uuid.test(value)) throw invalid();
    seen.add(field);
  }
  const domainId = values.get('domainId'), courseId = values.get('courseId');
  const sectionId = values.get('sectionId'), notionId = values.get('notionId');
  if (sectionId !== null || notionId !== null) {
    if (!domainId || !courseId || !sectionId || !notionId) throw invalid();
    return { domainId, courseId, sectionId, notionId };
  }
  if (courseId !== null) {
    if (!domainId) throw invalid();
    return { domainId, courseId };
  }
  return domainId === null ? {} : { domainId };
}

export const mapNotionKey = (ref: NotionRef) => [ref.domainId, ref.courseId, ref.sectionId, ref.notionId].join('/');
type MapRecord = { id: string; a: NotionRef; b: NotionRef };
type Lookup = (ref: NotionRef) => Promise<NotionMapNode>;

/** Build a bounded induced map; a centered map shows only its incident
 * edges. Prefer connected nodes before filling with isolated active notions. */
export async function buildNotionMap(
  scope: NotionMapScope, links: MapRecord[], lookup: Lookup, library: () => AsyncIterable<NotionMapNode>,
): Promise<NotionMap> {
  const nodes = new Map<string, NotionMapNode>();
  const edges: NotionMapEdge[] = [];
  let truncated = false;
  const center = scope.notionId ? mapNotionKey(scope) : undefined;
  if (scope.notionId) {
    const node = await lookup(scope);
    nodes.set(node.notionId, node);
  }

  const within = (ref: NotionRef) => (!scope.domainId || scope.domainId === ref.domainId) &&
    (!scope.courseId || scope.courseId === ref.courseId);
  const known = (ref: NotionRef) => {
    const node = nodes.get(ref.notionId);
    return node && mapNotionKey(node) === mapNotionKey(ref) ? node : undefined;
  };
  const lookupActive = async (ref: NotionRef) => {
    const present = known(ref);
    if (present) return present;
    try { return await lookup(ref); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  };

  for (const link of links) {
    if (center ? mapNotionKey(link.a) !== center && mapNotionKey(link.b) !== center
      : !within(link.a) || !within(link.b)) continue;
    if (link.a.notionId === link.b.notionId) continue;
    const additions = Number(!known(link.a)) + Number(!known(link.b));
    if (truncated && (edges.length >= maxEdges || nodes.size + additions > maxNodes)) continue;
    const a = await lookupActive(link.a);
    if (!a) continue;
    const b = await lookupActive(link.b);
    if (!b) continue;
    if ((nodes.has(a.notionId) && !known(a)) || (nodes.has(b.notionId) && !known(b))) continue;
    if (edges.length >= maxEdges || nodes.size + additions > maxNodes) {
      truncated = true;
      continue;
    }
    nodes.set(a.notionId, a);
    nodes.set(b.notionId, b);
    edges.push({ id: link.id, a: a.notionId, b: b.notionId });
  }

  if (!center) {
    for await (const node of library()) {
      if (nodes.has(node.notionId)) continue;
      if (nodes.size >= maxNodes) { truncated = true; break; }
      nodes.set(node.notionId, node);
    }
  }
  return { nodes: [...nodes.values()], edges, truncated };
}

export async function handleNotionMapRequest(req: IncomingMessage, res: ServerResponse, store: NotionLinkStore): Promise<boolean> {
  const url = req.url ?? '';
  if (req.method !== 'GET' || (url !== '/api/notion-map' && !url.startsWith('/api/notion-map?'))) return false;
  const data = await store.map(readScope(url));
  const buffer = Buffer.from(JSON.stringify(data));
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store',
  });
  res.end(buffer);
  return true;
}
