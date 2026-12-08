import {safeSourceUrl,sourceLabels,type NotionSource} from './notion-model';

export const citationKey=(source:NotionSource)=>JSON.stringify([source.kind,source.label,source.url??'',source.locator??'']);
export function distinctCitations(...groups:NotionSource[][]){
  return [...new Map(groups.flat().map(source=>[citationKey(source),source])).values()];
}
export function citationLabel(source:NotionSource){
  return [sourceLabels[source.kind]+' : '+source.label,source.locator,source.url].filter(Boolean).join(' · ');
}
export function RelationCitation({citation}:{citation?:NotionSource}){
  if(!citation)return <p>Aucune source déclarée pour ce lien.</p>;
  const url=citation.url?safeSourceUrl(citation.url):null;
  return <p><strong>Source déclarée pour ce lien :</strong> {sourceLabels[citation.kind]} :{' '}
    {url?<a href={url} target="_blank" rel="noopener noreferrer">{citation.label}</a>:citation.label}
    {citation.locator?' · '+citation.locator:''}
  </p>;
}
