/* E16-US10: the documents of the library, filterable by type and by course. Pure helpers. */
export type DocumentKind='pdf'|'docx'|'image'|'text'|'web'|'media';
/** The list API sends metadata only: no prepared content. */
type SourceLike={id:string;kind?:string;createdAt:string};

export const documentKindLabels:Record<DocumentKind,string>={pdf:'PDF',docx:'Word',image:'Image',text:'Texte',web:'Page web',media:'Audio ou vidéo'};
export function documentKind(source:Pick<SourceLike,'kind'>):DocumentKind{
  const kind=source.kind??'pdf';
  return kind==='audio'||kind==='video'?'media':kind in documentKindLabels?kind as DocumentKind:'pdf';
}

/** The kinds present, in a stable order, so the filter only offers what exists. */
export function presentKinds(sources:readonly Pick<SourceLike,'kind'>[]):DocumentKind[]{
  const present=new Set(sources.map(documentKind));
  return (Object.keys(documentKindLabels) as DocumentKind[]).filter(kind=>present.has(kind));
}
/** Newest first; the course filter keeps the sources attached to that course. */
export function filterDocuments<T extends SourceLike>(sources:readonly T[],filter:{kind?:DocumentKind|'';courseSources?:ReadonlySet<string>|null}):T[]{
  return sources.filter(source=>(!filter.kind||documentKind(source)===filter.kind)&&(!filter.courseSources||filter.courseSources.has(source.id)))
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
