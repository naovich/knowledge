import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { BookOrigin } from './notions.ts';
import { ApiError, type Prepared, type Source } from './model.ts';
import { sourceIdPattern, type SourceStore } from './storage.ts';

type OutlineKind = 'part' | 'chapter' | 'section' | 'appendix';
export type BookSegment = {
  id: string; kind: OutlineKind | 'page'; title?: string; level?: number; page?: number;
};
type Slice = { segment: BookSegment; indexes: number[] };
type BookWarning = NonNullable<Prepared['processingLimits']>[number];
const maxSegments = 500;
const maxSegmentChars = 80_000;
const maxWarnings = 80;
const versionPattern = /^[a-f0-9]{64}$/;
const segmentPattern = /^(?:p[1-9]\d{0,15}|s\d{1,8})$/;
const pageNumber = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const isOutlineKind = (kind: string): kind is OutlineKind => ['part','chapter','section','appendix'].includes(kind);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const stale = () => new ApiError(409, 'STALE_BOOK_VERSION', 'La préparation du livre a changé. Recharge le parcours.');
const missing = () => new ApiError(404, 'BOOK_SEGMENT_NOT_FOUND', 'Ce passage n’existe pas dans la préparation du livre.');
const invalid = () => new ApiError(400, 'INVALID_BOOK_PROGRESS', 'Envoie le passage, la version du livre et ton choix de lecture.');
const unreadable = () => new ApiError(422, 'BOOK_PROGRESS_UNREADABLE', 'La progression locale de ce livre est illisible.');
const writes = new Map<string, Promise<void>>();

function project(source: Source) {
  const blocks = source.prepared?.blocks ?? [];
  const outline = source.prepared?.tableOfContents ?? [];
  const warnings: BookWarning[] = (source.prepared?.processingLimits ?? []).slice(0, maxWarnings).map(item => ({
    code: item.code.slice(0, 100), message: item.message.slice(0, 1000),
    ...(pageNumber(item.sourceRef?.page) ? { sourceRef: { page: item.sourceRef.page } } : {}),
  }));
  function warn(code: string, message: string) { warnings.push({ code,message }); }
  if ((source.prepared?.processingLimits?.length ?? 0) > maxWarnings)
    warn('BOOK_LIMITS_TRUNCATED','D’autres avertissements sont consultables sur la source.');
  if (source.status === 'error') warn('BOOK_PREPARATION_ERROR',
    source.prepared ? 'La dernière préparation a échoué. Le parcours repose sur le résultat précédent.' :
      'Le PDF est disponible, mais sa préparation n’a pas abouti.');
  const byId = new Map(blocks.map((block, index) => [block.blockId,index]));
  const firstOnPage = new Map<number,number>();
  for (const [index, block] of blocks.entries()) {
    const page = block.sourceRef?.page;
    if (pageNumber(page) && !firstOnPage.has(page)) firstOnPage.set(page,index);
  }
  const starts = new Map<number,BookSegment>();
  let weakOutline = false;
  for (const [position, entry] of outline.entries()) {
    if (!isOutlineKind(entry.kind)) continue;
    const entryPage = entry.sourceRef?.page;
    const blockIndex = entry.blockId ? byId.get(entry.blockId) : undefined;
    const start = blockIndex ?? (pageNumber(entryPage) ? firstOnPage.get(entryPage) : undefined);
    if (start === undefined || starts.has(start)) { weakOutline = true; continue; }
    const blockPage = blocks[start]?.sourceRef?.page;
    const page = pageNumber(blockPage) ? blockPage : pageNumber(entryPage) ? entryPage : undefined;
    starts.set(start, { id:'s'+position,kind:entry.kind,
      ...(entry.title?.trim() ? {title:entry.title.trim().slice(0,300)} : {}),
      ...(entry.level && entry.level <= 12 ? {level:entry.level} : {}),
      ...(page !== undefined ? {page} : {}),
    });
  }
  if (weakOutline && starts.size) warn('BOOK_UNANCHORED_OUTLINE','Certaines entrées S1 sans passage distinct ne sont pas proposées comme segments.');
  const anchors = [...starts.keys()].sort((a,b)=>a-b);
  const structure = anchors.length > 0 ? 's1' as const : 'pages' as const;
  const slices: Slice[] = [];
  if (anchors.length) {
    for (const [position,start] of anchors.entries()) slices.push({
      segment: starts.get(start)!,
      indexes: Array.from({length:(anchors[position+1]??blocks.length)-start},(_,i)=>start+i),
    });
  }
  const pageGroups = new Map<number,number[]>();
  let currentPage: number|undefined;
  let unanchored = false;
  for (let index=0; index<(anchors[0]??blocks.length); index++) {
    const block=blocks[index]!;
    if (pageNumber(block.sourceRef?.page)) currentPage=block.sourceRef.page;
    if (currentPage===undefined) { unanchored ||= Boolean(block.text.trim()); continue; }
    const grouped=pageGroups.get(currentPage)??[];
    grouped.push(index); pageGroups.set(currentPage,grouped);
  }
  if (!anchors.length) for (const entry of outline) {
    const page=entry.sourceRef?.page;
    if (pageNumber(page) && !pageGroups.has(page)) pageGroups.set(page,[]);
  }
  const totalSegments=pageGroups.size+slices.length;
  slices.unshift(...[...pageGroups.entries()].sort(([a],[b])=>a-b).slice(0,maxSegments).map(([page,indexes]):Slice => ({
    segment:{id:'p'+page,kind:'page',page},indexes,
  })));
  if (unanchored) warn('BOOK_UNANCHORED_TEXT','Du texte sans référence n’est pas repris dans le parcours. Il reste consultable sur la source.');
  if (structure === 'pages' && slices.length)
    warn('BOOK_PAGE_FALLBACK','Aucun chapitre exploitable détecté. Seules les références de pages fournies par S1 sont proposées.');
  if (!slices.length) warn('BOOK_NO_SEGMENTS','Aucun passage référencé n’est disponible. Le PDF original reste consultable.');
  if (totalSegments > maxSegments) warn('BOOK_SEGMENTS_TRUNCATED','Le parcours n’affiche que les 500 premiers segments détectés.');
  const bounded = slices.slice(0,maxSegments);
  if (bounded.some(slice => !slice.indexes.some(index => blocks[index]?.text.trim())))
    warn('BOOK_UNREADABLE_SEGMENTS','Certains passages n’ont pas de texte préparé. Ouvre la page du PDF lorsqu’elle est disponible.');
  if (bounded.some(slice => slice.indexes.reduce((count,index) => count + (blocks[index]?.text.length ?? 0) + 2,0) > maxSegmentChars))
    warn('BOOK_TEXT_TRUNCATED','Le texte préparé de certains passages est trop long pour être affiché intégralement. Le PDF original reste la référence.');
  const status = !bounded.length ? 'empty' as const : warnings.length || source.status !== 'ready'
    ? 'partial' as const : 'ready' as const;
  const version = createHash('sha256').update('knowledge-book/v1\0').update(source.id).update('\0')
    .update(JSON.stringify(source.prepared)).digest('hex');
  return {
    structure: bounded.length ? structure : 'none' as const, slices: bounded, blocks, status, warnings, version,
  };
}

export async function makeBookStore(dataDir: string, sources: Pick<SourceStore,'get'|'file'>) {
  const dir=join(await realpath(dataDir),'book-reading');
  await mkdir(dir,{mode:0o700}).catch(error=>{ if (!record(error)||error.code!=='EEXIST') throw error; });
  const stat=await lstat(dir);
  if (!stat.isDirectory() || (stat.mode&0o077)!==0 || (process.getuid && stat.uid!==process.getuid()))
    throw new Error('Dossier local de lecture non privé.');
  const path = (id: string) => join(dir,id+'.json');

  async function load(id: string) {
    if (!sourceIdPattern.test(id)) throw new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
    const source=await sources.get(id);
    if (source.kind && source.kind !== 'pdf')
      throw new ApiError(415,'BOOK_PDF_REQUIRED','Le mode Livre ouvre uniquement un PDF.');
    const original=await sources.file(source).catch(error=>{
      if (record(error) && ['ENOENT','ELOOP'].includes(String(error.code)))
        throw new ApiError(422,'SOURCE_UNREADABLE','Le PDF original est introuvable ou illisible.');
      throw error;
    });
    try {
      const file=await original.stat();
      if (!file.isFile() || !file.size)
        throw new ApiError(422,'SOURCE_UNREADABLE','Le PDF original est illisible.');
    } finally { await original.close(); }
    return { source, projection:project(source) };
  }

  async function progress(id: string, version: string): Promise<Set<string>> {
    try {
      const file=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW);
      try {
        const stat=await file.stat();
        if (!stat.isFile() || stat.size > 24_000 || (stat.mode&0o077)!==0 ||
          (process.getuid && stat.uid!==process.getuid())) throw unreadable();
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schema!==1 || typeof value.version!=='string' || !versionPattern.test(value.version) ||
          !Array.isArray(value.completed) || value.completed.length>maxSegments ||
          !value.completed.every(id=>typeof id==='string' && segmentPattern.test(id)) ||
          new Set(value.completed).size!==value.completed.length) throw unreadable();
        return new Set(value.version===version?value.completed:[]);
      } finally { await file.close(); }
    } catch (error) {
      if (error instanceof SyntaxError || (record(error) && error.code==='ELOOP')) throw unreadable();
      if (record(error) && error.code==='ENOENT') return new Set();
      throw error;
    }
  }

  async function persist(id: string, version: string, completed: Set<string>) {
    const temp=join(dir,'.read-'+randomUUID());
    try {
      const file=await open(temp,'wx',0o600);
      try { await file.writeFile(JSON.stringify({schema:1,version,completed:[...completed]})); await file.sync(); }
      finally { await file.close(); }
      await rename(temp,path(id));
    } finally { await rm(temp,{force:true}); }
  }
  const view=(source:Source, projection:ReturnType<typeof project>, marked:Set<string>)=>{
    const segments=projection.slices.map(({segment})=>({...segment,completed:marked.has(segment.id)}));
    return {
      sourceId:source.id,filename:source.filename,context:source.context,version:projection.version,
      status:projection.status,structure:projection.structure,warnings:projection.warnings,segments,
      progress:{completed:segments.filter(segment=>segment.completed).length,total:segments.length},
    };
  };
  return {
    async read(id:string) {
      const {source,projection}=await load(id);
      return {book:view(source,projection,await progress(id,projection.version))};
    },
    async manualStudyProjection(id:string){
      const {projection}=await load(id);
      return {version:projection.version,segments:projection.slices.map(({segment})=>segment.id)};
    },
    async notionOrigin(id:string,segmentId:string,version:string):Promise<BookOrigin>{
      const {source,projection}=await load(id);
      if(projection.version!==version)throw stale();
      const slice=projection.slices.find(slice=>slice.segment.id===segmentId);
      if(!slice)throw missing();
      if(!slice.indexes.some(index=>projection.blocks[index]?.text.trim()))
        throw new ApiError(409,'BOOK_SEGMENT_NOT_READY','Ce passage n’a pas encore de texte préparé exploitable.');
      const {title,page}=slice.segment;
      const passage=title|| (pageNumber(page)?'Page '+page:'');
      const label=[source.filename,passage].filter(Boolean).join(' · ')
        .replace(/[\u0000-\u001f\u007f]/gu,' ').trim().slice(0,520).toWellFormed()||'PDF importé';
      return {sourceId:source.id,version:projection.version,segmentId:slice.segment.id,label,
        ...(pageNumber(page)?{page}:{})};
    },
    async segmentPreparation(id:string,segmentId:string,version:string) {
      if(!versionPattern.test(version))
        throw new ApiError(400,'INVALID_BOOK_SUMMARY_VERSION','Indique la version du livre affichée.');
      const {source,projection}=await load(id);
      if(projection.version!==version)throw stale();
      const slice=projection.slices.find(slice=>slice.segment.id===segmentId);
      if(!slice)throw missing();
      const blocks:NonNullable<Prepared['blocks']>=[];
      const pages=new Set<number>();
      if(slice.segment.page)pages.add(slice.segment.page);
      let text='', omitted=false;
      for(const index of slice.indexes){
        const block=projection.blocks[index];
        const page=block?.sourceRef?.page;
        if(pageNumber(page))pages.add(page);
        const excerpt=block?.text.trim();
        if(!block||!excerpt)continue;
        const separator=text?'\n\n':'';
        const start=text.length+separator.length;
        const end=start+excerpt.length;
        // Never widen a passage to adjacent segments or transmit an incomplete fabricated block.
        if(omitted||end>maxSegmentChars){omitted=true;continue;}
        text+=separator+excerpt;
        blocks.push({blockId:block.blockId,text:excerpt,kind:block.kind,
          ...(pageNumber(page)?{sourceRef:{page}}:{}),fullTextRange:{start,end,unit:'character',format:'plain'}});
      }
      const processingLimits=(source.prepared?.processingLimits??[]).filter(limit=>
        !pageNumber(limit.sourceRef?.page)||pages.has(limit.sourceRef.page)).slice(0,maxWarnings);
      if(source.status==='error')processingLimits.push({code:'BOOK_OLDER_PREPARATION',message:'La dernière préparation n’a pas abouti.'});
      return {prepared:{fullText:text,blocks,processingLimits} satisfies Prepared,omitted};
    },
    async segment(id:string, segmentId:string) {
      const {projection}=await load(id);
      const slice=projection.slices.find(slice=>slice.segment.id===segmentId);
      if (!slice) throw missing();
      let text='',truncated=false;
      for (const index of slice.indexes) {
        const block=projection.blocks[index]?.text.trim();
        if (!block) continue;
        const next=(text?'\n\n':'')+block;
        if (text.length+next.length>maxSegmentChars) {
          text+=next.slice(0,maxSegmentChars-text.length).toWellFormed();
          truncated=true; break;
        }
        text+=next;
      }
      const marked=await progress(id,projection.version);
      return {version:projection.version,segment:{...slice.segment,completed:marked.has(segmentId),text,truncated}};
    },
    async mark(id:string, input:unknown) {
      if (!sourceIdPattern.test(id)) throw new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
      if (!record(input)||Object.keys(input).some(key=>!['version','segmentId','completed'].includes(key))||
        typeof input.version!=='string'||!versionPattern.test(input.version)||
        typeof input.segmentId!=='string'||!segmentPattern.test(input.segmentId)||typeof input.completed!=='boolean') throw invalid();
      const {version,segmentId,completed}=input;
      const key=path(id);
      const pending=(writes.get(key)??Promise.resolve()).then(async()=>{
        const {source,projection}=await load(id);
        if (projection.version!==version) throw stale();
        const allowed=new Set(projection.slices.map(({segment})=>segment.id));
        if (!allowed.has(segmentId)) throw missing();
        const marked=await progress(id,version);
        for (const existing of marked) if (!allowed.has(existing)) marked.delete(existing);
        if (marked.has(segmentId)!==completed) {
          if (completed) marked.add(segmentId); else marked.delete(segmentId);
          await persist(id,version,marked);
        }
        return {book:view(source,projection,marked)};
      });
      const queued=pending.then(()=>{},()=>{});
      writes.set(key,queued);
      try {return await pending;}
      finally {if (writes.get(key)===queued) writes.delete(key);}
    },
  };
}

export type BookStore=Awaited<ReturnType<typeof makeBookStore>>;
