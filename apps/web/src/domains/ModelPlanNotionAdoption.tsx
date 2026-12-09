import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {notionCreatedEvent} from './notion-model';
import {listStructure,type StructureNode} from './structure-model';
import {adoptS3ModelNotion,S3CoursePlanApiError,type S3SuggestedNotion} from './s3-course-plan-api';

export type AdoptedPlanNotion={sectionId:string;notionId:string};

export function ModelPlanNotionAdoption({domainId,courseId,notion,receipt,suggestedSectionId,locked,onAdded,onCancel}:{
  domainId:string;courseId:string;notion:S3SuggestedNotion;receipt:string;suggestedSectionId?:string;locked:boolean;onAdded:(saved:AdoptedPlanNotion)=>void;onCancel:()=>void;
}){
  const id=useId(),heading=useRef<HTMLHeadingElement>(null),write=useRef<AbortController|null>(null);
  const [nodes,setNodes]=useState<StructureNode[]|null>(null),[chosenSectionId,setSectionId]=useState<string|undefined>();
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [added,setAdded]=useState<AdoptedPlanNotion|null>(null);
  useEffect(()=>{
    heading.current?.focus();
    const read=new AbortController();
    void listStructure(domainId,courseId,read.signal)
      .then(items=>{if(!read.signal.aborted)setNodes(items);})
      .catch(()=>{if(!read.signal.aborted)setError('Les sections du cours n’ont pas pu être chargées.');});
    return ()=>{read.abort();write.current?.abort();};
  },[domainId,courseId]);
  const sections=nodes?.filter(node=>node.kind==='section')??[];
  const suggested=sections.find(node=>node.id===suggestedSectionId);
  const sectionId=chosenSectionId??suggested?.id??'';
  const selected=sections.find(node=>node.id===sectionId);
  const label=(node:StructureNode)=>{
    const parent=nodes?.find(item=>item.id===node.parentId);
    const module=nodes?.find(item=>item.id===parent?.parentId);
    return [module?.name,parent?.name,node.name].filter(Boolean).join(' › ');
  };
  async function confirm(){
    if(!selected||locked||write.current||added)return;
    const controller=new AbortController();write.current=controller;
    setBusy(true);setError('');
    try{
      const saved=await adoptS3ModelNotion(domainId,courseId,selected.id,{receipt,notionId:notion.id,confirm:true},controller.signal);
      if(!controller.signal.aborted){
        setAdded(saved);onAdded(saved);
        window.dispatchEvent(new CustomEvent(notionCreatedEvent,{detail:{domainId,courseId,sectionId:saved.sectionId}}));
      }
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof S3CoursePlanApiError&&cause.status<500?cause.message:
        'Impossible de vérifier l’ajout. Réessaie dans cette même section ; la notion ne sera pas créée deux fois.');
    }finally{
      if(!controller.signal.aborted){write.current=null;setBusy(false);}
    }
  }
  return <aside className="domains-conflict" aria-labelledby={id+'title'} aria-busy={busy}>
    <h6 id={id+'title'} ref={heading} tabIndex={-1}>Préparer l’ajout de « {notion.label} »</h6>
    {added?<p role="status">Notion présente dans le cours. <Link
      to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
      params={{domainId,courseId,sectionId:added.sectionId,notionId:added.notionId}}>Ouvrir la notion</Link></p>:
      <>
        <p>Vérifie la section de destination. Seule cette notion et ses références seront ajoutées ; le plan restera inchangé.</p>
        {nodes===null&&!error?<p role="status">Chargement des sections…</p>:null}
        {nodes&&sections.length===0?<p>Ajoute d’abord une section à ton cours, puis génère un nouvel aperçu.</p>:null}
        {sections.length>0&&<label>Section de destination
          <select value={sectionId} disabled={busy||locked} onChange={event=>setSectionId(event.currentTarget.value)}>
            <option value="">Choisir une section</option>
            {sections.map(section=><option key={section.id} value={section.id}>{label(section)}</option>)}
          </select>
        </label>}
        {selected&&<p>{selected===suggested?'Section issue du plan proposée':'Destination'} : {label(selected)}.</p>}
        <button type="button" className="primary" disabled={!selected||busy||locked} onClick={()=>void confirm()}>Confirmer l’ajout de cette notion</button>
      </>}
    {error&&<p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={onCancel}>{added?'Fermer le résultat':'Annuler l’ajout'}</button>
  </aside>;
}
