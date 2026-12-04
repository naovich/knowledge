import type { IncomingMessage, ServerResponse } from 'node:http';

import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { Course, CourseStore } from './courses.ts';
import type { Domain, DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';

export type TreeScope =
  | { domainId?: undefined; courseId?: undefined; nodeId?: undefined }
  | { domainId: string; courseId?: undefined; nodeId?: undefined }
  | { domainId: string; courseId: string; nodeId?: string };
export type TreeNode = {
  id: string; kind: 'domain' | 'course' | 'module' | 'chapter' | 'section' | 'notion';
  name: string; domainId: string; courseId?: string; sectionId?: string; children: TreeNode[];
};
export type LibraryTree = { parentScope: TreeScope | null; roots: TreeNode[]; truncated: boolean };

type Library = {
  domains: Pick<DomainStore, 'list' | 'get'>; courses: Pick<CourseStore, 'list'>;
  structure: Pick<CourseStructureStore, 'list'>; notions: Pick<NotionStore, 'list'>;
};
const maxNodes = 500;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields = ['domainId', 'courseId', 'nodeId'];
const invalid = () => new ApiError(400, 'INVALID_LIBRARY_TREE_SCOPE', 'Choisis un domaine, un cours ou un élément dans son contexte.');
const missingCourse = () => new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
const missingNode = () => new ApiError(404, 'TREE_NODE_NOT_FOUND', 'Cet élément n’existe pas dans l’arbre de ce cours.');

function readScope(url: string): TreeScope {
  const values = new URLSearchParams(url.slice('/api/library-tree'.length));
  const seen = new Set<string>();
  for (const [field, value] of values) {
    if (!fields.includes(field) || seen.has(field) || !uuid.test(value)) throw invalid();
    seen.add(field);
  }
  const domainId = values.get('domainId'), courseId = values.get('courseId'), nodeId = values.get('nodeId');
  if (nodeId && !courseId) throw invalid();
  if (courseId) {
    if (!domainId) throw invalid();
    return { domainId, courseId, ...(nodeId ? { nodeId } : {}) };
  }
  return domainId === null ? {} : { domainId };
}

function groupBranches(nodes: StructureNode[]) {
  // StructureStore.list already orders each sibling group using saved positions.
  const children = new Map<string, StructureNode[]>();
  for (const node of nodes) {
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  return children;
}

/** Read the persisted hierarchy exactly; content, links and mastery are
 * deliberately not part of this structural view. */
export async function buildLibraryTree(scope: TreeScope, library: Library): Promise<LibraryTree> {
  const roots: TreeNode[] = [];
  let parentScope: TreeScope | null = null;
  let truncated = false;
  let count = 0;
  function allocate(value: Omit<TreeNode, 'children'>): TreeNode | null {
    if (count === maxNodes) { truncated = true; return null; }
    count++;
    return { ...value, children:[] };
  }

  async function structureNode(domainId: string, courseId: string, item: StructureNode, branches: ReturnType<typeof groupBranches>) {
    const node = allocate({ id:item.id,kind:item.kind,name:item.name,domainId,courseId });
    if (!node) return null;
    if (item.kind === 'section') {
      for (const notion of await library.notions.list(domainId,courseId,item.id)) {
        const child = allocate({ id:notion.id,kind:'notion',name:notion.name,domainId,courseId,sectionId:item.id });
        if (!child) break;
        node.children.push(child);
      }
    } else {
      for (const child of branches.get(item.id) ?? []) {
        const nested = await structureNode(domainId,courseId,child,branches);
        if (!nested) break;
        node.children.push(nested);
        if (truncated) break;
      }
    }
    return node;
  }

  async function courseNode(domainId: string, course: Course) {
    const node = allocate({ id:course.id,kind:'course',name:course.name,domainId,courseId:course.id });
    if (!node) return null;
    const branches = groupBranches(await library.structure.list(domainId,course.id));
    for (const item of branches.get(course.id) ?? []) {
      const child = await structureNode(domainId,course.id,item,branches);
      if (!child) break;
      node.children.push(child);
      if (truncated) break;
    }
    return node;
  }

  async function domainNode(domain: Domain) {
    const node = allocate({ id:domain.id,kind:'domain',name:domain.name,domainId:domain.id });
    if (!node) return null;
    for (const course of await library.courses.list(domain.id)) {
      const child = await courseNode(domain.id,course);
      if (!child) break;
      node.children.push(child);
      if (truncated) break;
    }
    return node;
  }

  if (!scope.domainId) {
    for (const domain of await library.domains.list()) {
      const node = await domainNode(domain);
      if (!node) break;
      roots.push(node);
      if (truncated) break;
    }
    return { parentScope,roots,truncated };
  }

  const domain = await library.domains.get(scope.domainId);
  if (!scope.courseId) {
    parentScope = {};
    roots.push((await domainNode(domain))!);
  } else {
    const course = (await library.courses.list(domain.id)).find(item=>item.id===scope.courseId);
    if (!course) throw missingCourse();
    if (!scope.nodeId) {
      parentScope = { domainId:domain.id };
      roots.push((await courseNode(domain.id,course))!);
    } else {
      const nodes = await library.structure.list(domain.id,course.id);
      const item = nodes.find(node=>node.id===scope.nodeId);
      if (!item) throw missingNode();
      parentScope = { domainId:domain.id,courseId:course.id,...(item.parentId!==course.id?{nodeId:item.parentId}:{}) };
      roots.push((await structureNode(domain.id,course.id,item,groupBranches(nodes)))!);
    }
  }
  return { parentScope,roots,truncated };
}

/** Mount after loopback request controls; the library tree never writes. */
export async function handleLibraryTreeRequest(req: IncomingMessage, res: ServerResponse, library: Library): Promise<boolean> {
  const url = req.url ?? '';
  if (req.method !== 'GET' || (url !== '/api/library-tree' && !url.startsWith('/api/library-tree?'))) return false;
  const data = await buildLibraryTree(readScope(url),library);
  const buffer = Buffer.from(JSON.stringify(data));
  res.writeHead(200, {
    'content-type':'application/json; charset=utf-8','content-length':buffer.length,'cache-control':'no-store',
  });
  res.end(buffer);
  return true;
}
