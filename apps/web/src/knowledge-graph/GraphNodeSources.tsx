import {useEffect,useId,useState} from 'react';
import {GraphEvidenceLinks} from './GraphRelationEvidence';
import {getNotion,safeSourceUrl,sourceLabels,type NotionSource} from '../domains/notion-model';
import {type NotionIdentity} from '../domains/notion-links-model';
import {listTargetAttachments,roleLabels,type SourceAttachment} from '../source-attachments/model';

type State<T>={kind:'loading'}|{kind:'unavailable'}|{kind:'ready';value:T[]};
const initial={kind:'loading'} as const;

export function GraphNodeSources({node}:{node:NotionIdentity}){
  const prefix=useId();
  const {domainId,courseId,sectionId,notionId}=node;
  const [attachments,setAttachments]=useState<State<SourceAttachment>>(initial);
  const [references,setReferences]=useState<State<NotionSource>>(initial);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const scope={domainId,courseId,sectionId};
    const run=<T,>(load:Promise<T[]>,set:(state:State<T>)=>void)=>{
      load.then(value=>{if(!controller.signal.aborted)set({kind:'ready',value});})
        .catch(()=>{if(!controller.signal.aborted)set({kind:'unavailable'});});
    };
    run(listTargetAttachments({...scope,kind:'notion',id:notionId},controller.signal),setAttachments);
    run(getNotion(scope,notionId,controller.signal).then(result=>result.sources),setReferences);
    return ()=>controller.abort();
  },[domainId,courseId,sectionId,notionId,retry]);
  const failed=attachments.kind==='unavailable'||references.kind==='unavailable';
  const empty=attachments.kind==='ready'&&references.kind==='ready'&&!attachments.value.length&&!references.value.length;
  function refresh(){
    if(attachments.kind==='unavailable')setAttachments(initial);
    if(references.kind==='unavailable')setReferences(initial);
    setRetry(value=>value+1);
  }
  return <section className="typed-graph-node-sources" aria-labelledby={prefix+'node-sources'}>
    <h3 id={prefix+'node-sources'}>Sources de la notion sélectionnée</h3>
    <p className="assist-note">Ces références sont rattachées à la notion. Elles ne constituent pas une preuve de chacune de ses relations.</p>
    {(attachments.kind==='loading'||references.kind==='loading')&&<p role="status">Chargement des références…</p>}
    {attachments.kind==='unavailable'&&<p role="alert">Les sources de la bibliothèque rattachées à cette notion sont indisponibles.</p>}
    {references.kind==='unavailable'&&<p role="alert">Les références saisies sur cette notion sont indisponibles.</p>}
    {failed&&<button className="secondary" type="button" onClick={refresh}>Recharger les références</button>}
    {empty&&<p>Aucune source ni référence n’est enregistrée pour cette notion.</p>}
    {attachments.kind==='ready'&&attachments.value.length>0&&<ul aria-label="Sources rattachées dans la bibliothèque">
      {attachments.value.map(item=><li key={item.id}>
        <div><strong>{item.source.title||item.source.filename}</strong> · {roleLabels[item.role]??'Rôle non reconnu'}</div>
        <GraphEvidenceLinks source={item.source} reference={item.reference}/>
      </li>)}
    </ul>}
    {references.kind==='ready'&&references.value.length>0&&<ul aria-label="Références saisies sur la notion">
      {references.value.map((ref,index)=>{
        const href=ref.url?safeSourceUrl(ref.url):null;
        return <li key={index}>
          <p><strong>{ref.label}</strong> · {sourceLabels[ref.kind]??'Type non reconnu'}</p>
          {ref.locator&&<p>Repère : {ref.locator}</p>}
          {href&&<a href={href} target="_blank" rel="noopener noreferrer">Consulter la référence</a>}
        </li>;
      })}
    </ul>}
  </section>;
}
