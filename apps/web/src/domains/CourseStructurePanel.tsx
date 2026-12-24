import {plainDisclosure,passageLabel} from '../ui/wording';
import {Link} from '@tanstack/react-router';
import {ArrowDown,ArrowUp,ChevronRight,Ellipsis} from 'lucide-react';
import { useCallback,useEffect,useId,useRef,useState,type FormEvent,type ReactNode } from 'react';
import {sourceOriginal} from '../api';
import {ContentTags} from './TagPanels';
import {TargetSourceAttachments} from '../SourceAttachments';
import { NotionPanel } from './NotionPanel';
import { HierarchyEditor } from './HierarchyEditor';
import {MoveWithinCourse} from './MoveWithinCourse';
import {DeleteElement} from './DeleteElement';
import {affectedText,deleteStructureNode,descendants} from './delete-model';
import { preserveNewerNodeEdits,type EditableElement } from './element-edit-model';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import { addStructureNode,listStructure,readStructureSnapshot,neighboringOrder,nextStructureKind,orderedChildren,saveStructureOrder,structureLabels,structureNameError,type StructureFields,type StructureKind,type StructureNode } from './structure-model';
import {readCourseProgress} from './learning-evidence-model';
import {notionMovedEvent} from './MoveNotion';
import {notionCreatedEvent,notionDeletedEvent} from './notion-model';
import {levelName,NodeMastery,structureMastery,type StructureMasteryData} from './StructureMastery';

const blank:StructureFields={name:'',description:'',goal:''};
const label=(kind:StructureKind)=>structureLabels[kind];
const lower=(kind:StructureKind)=>label(kind).toLocaleLowerCase('fr');
const indefinite=(kind:StructureKind)=>kind==='section'?'une section':'un '+lower(kind);
/** A short plan is shown whole; a longer one opens with its chapters folded. */
const wholePlanLimit=12;
const failure=(error:unknown)=>error instanceof Error?error.message:'La structure est momentanément inaccessible.';

export function CourseStructurePanel({domainId,courseId,courseName,focusNodeId}:{domainId:string;courseId:string;courseName:string;focusNodeId?:string}){
  const id=useId();
  const [nodes,setNodes]=useState<StructureNode[]>([]),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [loadError,setLoadError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [sectionOpen,setSectionOpen]=useState<string|null>(null),[visitedSections,setVisitedSections]=useState<ReadonlySet<string>>(()=>new Set());
  const [editing,setEditing]=useState<string|null>(null),[edited,setEdited]=useState<ReadonlySet<string>>(()=>new Set());
  /** Modules and chapters the learner folded or unfolded; the others follow the default. */
  const [folds,setFolds]=useState<ReadonlyMap<string,boolean>>(()=>new Map());
  /** Decided when the plan is first read, so that adding an element never folds the chapters around it. */
  const [longPlan,setLongPlan]=useState<boolean|null>(null);
  const [menu,setMenu]=useState<string|null>(null);
  /** Menus and contents opened once stay mounted (hidden): a save, a move or a text being typed goes on. */
  const visitedMenus=useRef(new Set<string>()),visitedInside=useRef(new Set<string>());
  const unfolded=(node:StructureNode)=>folds.get(node.id)??(node.kind==='module'||!longPlan);
  /** Whether an element is `ancestor` or sits under it. */
  const within=(nodeId:string|null|undefined,ancestor:string)=>{
    for(let id=nodeId;id;id=nodes.find(item=>item.id===id)?.parentId)if(id===ancestor)return true;
    return false;
  };
  const [editor,setEditor]=useState<{kind:StructureKind;parentId:string;parentName:string}|null>(null);
  const [draft,setDraft]=useState<StructureFields>(blank),[attempted,setAttempted]=useState(false),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null),nameInput=useRef<HTMLInputElement|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void listStructure(domainId,courseId,abort.signal)
      .then(result=>{if(!abort.signal.aborted){setNodes(current=>preserveNewerNodeEdits(current,result));setLongPlan(current=>current??result.length>wholePlanLimit);setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(failure(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[domainId,courseId,reload]);
  // Mastery comes from E10 and loads beside the structure: missing or failing, it never blocks navigation or editing.
  const [mastery,setMastery]=useState<StructureMasteryData|null>(null),[masteryError,setMasteryError]=useState(false);
  const [masteryReload,setMasteryReload]=useState(0),refreshMastery=useCallback(()=>setMasteryReload(n=>n+1),[]);
  useEffect(()=>{
    const abort=new AbortController();setMasteryError(false);setMastery(null);
    void readCourseProgress(domainId,courseId,abort.signal)
      .then(progress=>{if(!abort.signal.aborted)setMastery(structureMastery(progress));})
      .catch(()=>{if(!abort.signal.aborted){setMastery(null);setMasteryError(true);}});
    return ()=>abort.abort();
  },[domainId,courseId,reload,masteryReload]);
  // Creating, moving or deleting a notion changes the aggregates: read them again.
  useEffect(()=>{
    const events=[notionMovedEvent,notionCreatedEvent,notionDeletedEvent];
    for(const name of events)window.addEventListener(name,refreshMastery);
    return ()=>{for(const name of events)window.removeEventListener(name,refreshMastery);};
  },[refreshMastery]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  /** Unfolds the ancestors of an element, so that it can be shown and focused. */
  const unfoldTo=useCallback((nodeId:string,list:readonly StructureNode[])=>setFolds(current=>{
    const next=new Map(current);
    for(let node=list.find(item=>item.id===nodeId);node;node=list.find(item=>item.id===node!.parentId))next.set(node.id,true);
    return next;
  }),[]);
  const focusTarget=useRef<string|null>(null);
  useEffect(()=>{if(!loading&&focusNodeId){focusTarget.current=focusNodeId;unfoldTo(focusNodeId,nodes);}},[loading,focusNodeId,unfoldTo]);
  // The element exists only once its ancestors are unfolded.
  useEffect(()=>{
    const element=focusTarget.current&&document.getElementById('course-node-'+focusTarget.current);
    if(element){focusTarget.current=null;element.focus();}
  },[folds,nodes]);
  useEffect(()=>{
    const changed=(event:Event)=>{
      const detail=(event as CustomEvent<{domainId?:string;courseId?:string}>).detail;
      if(detail?.domainId===domainId&&detail.courseId===courseId){setLoading(true);setLoadError('');setReload(value=>value+1);}
    };
    window.addEventListener('knowledge:course-structure-changed',changed);
    return ()=>window.removeEventListener('knowledge:course-structure-changed',changed);
  },[domainId,courseId]);
  useEffect(()=>{if(editor)nameInput.current?.focus();},[editor]);
  const updateNode=useCallback((value:EditableElement)=>{if('kind' in value)setNodes(items=>items.map(node=>node.id===value.id&&node.revision<=value.revision
    ?{...node,name:value.name,description:value.description,goal:value.goal,revision:value.revision}:node));},[]);
  const nameError=attempted?structureNameError(draft.name):'';

  function begin(kind:StructureKind,parentId:string,parentName:string){
    setDraft(blank);setAttempted(false);setError('');setNotice('');setEditor({kind,parentId,parentName});
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!editor||request.current)return;
    const {kind,parentId}=editor;
    setAttempted(true);setError('');
    if(structureNameError(draft.name)){nameInput.current?.focus();return;}
    const abort=new AbortController();
    request.current=abort;setBusy(true);
    try{
      const node=await addStructureNode(domainId,courseId,kind,parentId,draft,abort.signal);
      if(!abort.signal.aborted){
        setNodes(current=>[...current.filter(c=>c.id!==node.id),node]);
        setEditor(null);setNotice(label(node.kind)+' « '+node.name+' » ajouté'+(node.kind==='section'?'e':'')+'.');
      }
    }catch(cause){if(!abort.signal.aborted)setError(failure(cause));}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  async function move(node:StructureNode,direction:-1|1){
    if(request.current)return;
    const change=neighboringOrder(nodes,node.parentId,node.id,direction);
    if(!change)return;
    const abort=new AbortController();
    request.current=abort;setBusy(true);setError('');setNotice('');
    try{
      const next=await saveStructureOrder(domainId,courseId,node.parentId,change,abort.signal);
      if(!abort.signal.aborted){
        setNodes(current=>preserveNewerNodeEdits(current,next));
        setNotice('Ordre enregistré.');
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='STALE_ORDER'){
        // Do not reapply an order based on a snapshot another editor changed.
        setError('L’ordre a changé dans une autre session. Aucun déplacement n’a été appliqué.');
        try{
          const remote=await listStructure(domainId,courseId,abort.signal);
          if(!abort.signal.aborted)setNodes(current=>preserveNewerNodeEdits(current,remote));
        }catch{
          if(!abort.signal.aborted)setLoadError('Impossible de recharger l’ordre. Recharge la structure avant un nouveau déplacement.');
        }
      }else setError(failure(cause));
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  function form(parentId:string){
    if(!editor||editor.parentId!==parentId)return null;
    return <form className="domains-form" onSubmit={create} aria-label={'Ajouter '+indefinite(editor.kind)+' dans '+editor.parentName} noValidate>
      <label htmlFor={id+'name'}>Nom {editor.kind==='section'?'de la section':'du '+lower(editor.kind)} <span aria-hidden="true">*</span></label>
      <input id={id+'name'} ref={nameInput} value={draft.name} maxLength={maxDomainName} disabled={busy} aria-required="true"
        aria-invalid={Boolean(nameError)} aria-describedby={nameError?id+'name-error':undefined}
        onChange={event=>setDraft({...draft,name:event.currentTarget.value})}/>
      {nameError&&<p id={id+'name-error'} className="domains-error" role="alert">{nameError}</p>}
      <label htmlFor={id+'description'}>Description <span>(facultative)</span></label>
      <textarea id={id+'description'} value={draft.description} maxLength={maxDomainText} rows={2} disabled={busy}
        onChange={event=>setDraft({...draft,description:event.currentTarget.value})}/>
      {editor.kind!=='section'&&<>
        <label htmlFor={id+'goal'}>Objectif <span>(facultatif)</span></label>
        <textarea id={id+'goal'} value={draft.goal} maxLength={maxDomainText} rows={2} disabled={busy}
          onChange={event=>setDraft({...draft,goal:event.currentTarget.value})}/>
      </>}
      <div className="domains-actions">
        <button type="submit" disabled={busy}>{busy?'Ajout…':'Enregistrer '+(editor.kind==='section'?'la section':'le '+lower(editor.kind))}</button>
        <button type="button" disabled={busy} onClick={()=>{setEditor(null);setError('');}}>Annuler l’ajout</button>
      </div>
    </form>;
  }

  function tree(parentId:string):ReactNode {
    const siblings=orderedChildren(nodes,parentId);
    if(!siblings.length)return null;
    return <ol className="domains-structure-list">
      {siblings.map((node,index)=>{
        const child=nextStructureKind[node.kind],position=index+1;
        const identity=label(node.kind)+' '+position+' : '+node.name;
        const isSection=node.kind==='section',open=isSection?sectionOpen===node.id:unfolded(node),tools=menu===node.id;
        if(open&&!isSection)visitedInside.current.add(node.id);
        if(tools)visitedMenus.current.add(node.id);
        // Folding would hide a form in use while it still blocks the other actions.
        const formInside=within(editor?.parentId,node.id)||editing!==node.id&&within(editing,node.id);
        const notionsOpen=within(sectionOpen,node.id);
        const inside=nodes.filter(item=>item.parentId===node.id).length;
        return <li key={node.id} id={'course-node-'+node.id} tabIndex={-1} className={'domains-structure-node is-'+node.kind}>
          <div className="domains-structure-summary">
            <button type="button" className="node-fold" disabled={!isSection&&open&&formInside} aria-expanded={open} aria-controls={id+(isSection?'notions-':'inside-')+node.id}
              onClick={()=>{
                if(!isSection){setFolds(current=>new Map(current).set(node.id,!open));return;}
                setVisitedSections(current=>new Set([...current,node.id]));setSectionOpen(open?null:node.id);
              }}>
              <ChevronRight aria-hidden="true"/><strong>{identity}</strong>
              {!isSection&&!open&&inside>0&&<small>{inside} {lower(child!)}{inside>1?'s':''}</small>}
            </button>
            <NodeMastery entry={mastery?.byNode.get(node.id)}/>
            <button type="button" className="node-icon node-more" aria-expanded={tools} aria-controls={id+'tools-'+node.id} aria-label={'Actions : '+identity} title="Actions"
              onClick={()=>setMenu(tools?null:node.id)}><Ellipsis aria-hidden="true"/></button>
          </div>
          <div className="node-panel" id={id+'tools-'+node.id} hidden={!tools}>{visitedMenus.current.has(node.id)&&<>
            <div className="node-tools">
              <button type="button" disabled={busy||index===0} aria-label={'Monter '+identity} onClick={()=>void move(node,-1)}><ArrowUp aria-hidden="true"/>Monter</button>
              <button type="button" disabled={busy||index===siblings.length-1} aria-label={'Descendre '+identity} onClick={()=>void move(node,1)}><ArrowDown aria-hidden="true"/>Descendre</button>
              <button type="button" aria-expanded={editing===node.id} aria-controls={id+'edit-'+node.id}
                onClick={()=>{setEdited(current=>new Set([...current,node.id]));setEditing(current=>current===node.id?null:node.id);}}>
                {editing===node.id?'Masquer l’édition':'Modifier '+(isSection?'la section':'le '+lower(node.kind))}
              </button>
              <MoveWithinCourse node={node} nodes={nodes} domainId={domainId} courseId={courseId} courseName={courseName}
                disabled={busy||!!editor||!!editing||notionsOpen} onMoved={(next,destination)=>{
                  setNodes(current=>preserveNewerNodeEdits(current,next.nodes));refreshMastery();setMenu(null);
                  setNotice('« '+next.node.name+' » déplacé vers '+destination+'.');
                  focusTarget.current=next.node.id;unfoldTo(next.node.id,next.nodes);
                }}/>
              <DeleteElement label={(node.kind==='section'?'la section':'le '+lower(node.kind))+' « '+node.name+' »'}
                disabled={busy||!!editor||!!editing||notionsOpen}
                check={signal=>readStructureSnapshot(domainId,courseId,signal).then(snapshot=>{
                  if(!snapshot.nodes.some(item=>item.id===node.id))throw new DomainApiError('STRUCTURE_NODE_NOT_FOUND','Cet élément n’existe plus.');
                  return snapshot;
                })}
                describe={snapshot=>affectedText(descendants(snapshot.nodes,node.id),true)||(node.kind==='section'?'ses notions':'')}
                remove={(snapshot,signal)=>deleteStructureNode(domainId,courseId,node.id,snapshot.structureRevision,signal)}
                onMissing={()=>{setLoading(true);setReload(n=>n+1);}}
                onDeleted={result=>{
                  setNotice(label(node.kind)+' « '+result.deleted.name+' » supprimé'+(node.kind==='section'?'e':'')+' de ta bibliothèque active.');
                  setReload(n=>n+1);refreshMastery();
                }}/>
            </div>
            {notionsOpen&&<p>Masque d’abord les notions ouvertes pour déplacer ou supprimer.</p>}
            <div className="node-meta">
              <ContentTags target={{kind:node.kind,id:node.id,domainId,courseId,label:identity}} names={{courses:{[courseId]:courseName}}}/>
              <TargetSourceAttachments target={{kind:node.kind,id:node.id,domainId,courseId}} label={identity}/>
            </div>
            {node.origin&&<p className="course-plan-provenance"><strong>Origine :</strong> {node.origin.kind==='s3-learning-plan' ? (node.origin.executionMode==='mock'
              ? (node.origin.provenanceKind==='generated'?'mode démonstration, contenu sans source':'mode démonstration, sans IA')
              : (plainDisclosure(node.origin.disclosure)+(node.origin.provenanceKind==='generated'?', contenu sans source':''))) : node.origin.kind==='local-topic-skeleton'?(node.origin.generation==='model'?'plan proposé par l’IA sans source, à vérifier':'brouillon de sujet sans source'):'plan automatique depuis les documents'}, niveau {levelName(node.origin.targetLevel).toLocaleLowerCase('fr')}.{' '}
              {node.origin.refs.map((ref,refIndex)=><span key={ref.sourceId+'-'+ref.blockId}>{refIndex?', ':''}{ref.sourceName} · {passageLabel(ref.blockId,undefined,false)}
                {ref.page?<a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer"> · page {ref.page}</a>:null}{ref.preparedVersion?<Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}}
                    search={{domainId,courseId,block:ref.blockId,version:ref.preparedVersion}}
                    aria-label={'Ouvrir le '+passageLabel(ref.blockId,undefined,false)+' dans '+ref.sourceName}> · voir le passage</Link>:null}</span>)}</p>}
          </>}</div>
          <div id={id+'edit-'+node.id} hidden={editing!==node.id}>
            {edited.has(node.id)&&<HierarchyEditor element={node} domainId={domainId} courseId={courseId} nodeId={node.id} onUpdated={updateNode}/>}
          </div>
          {(open||isSection)&&node.description&&<p>{node.description}</p>}
          {open&&node.goal&&<p><strong>Objectif :</strong> {node.goal}</p>}
          {isSection&&<div id={id+'notions-'+node.id} hidden={!open}>
            {visitedSections.has(node.id)&&<NotionPanel domainId={domainId} courseId={courseId} sectionId={node.id} sectionName={node.name} courseName={courseName} mastery={mastery?.byNotion}/>}
          </div>}
          {child&&<div className="node-inside" id={id+'inside-'+node.id} hidden={!open}>{visitedInside.current.has(node.id)&&<>
            {tree(node.id)}
            <button type="button" disabled={busy||Boolean(editor)} onClick={()=>begin(child,node.id,identity)}>Ajouter {indefinite(child)}</button>
            {form(node.id)}
          </>}</div>}
        </li>;
      })}
    </ol>;
  }

  return <section className="domains-structure" aria-label={'Structure du cours « '+courseName+' »'}>
    <div className="structure-head"><h3>Plan du cours</h3>
      {nodes.length>wholePlanLimit&&(()=>{
        const all=nodes.filter(node=>node.kind!=='section'),everyOpen=all.every(unfolded);
        return <button type="button" disabled={everyOpen&&(!!editor||!!editing)} onClick={()=>setFolds(new Map(all.map(node=>[node.id,node.kind==='module'||!everyOpen])))}>{everyOpen?'Replier les chapitres':'Tout déplier'}</button>;
      })()}</div>
    {mastery?<p className="hint">Ta maîtrise est comparée au niveau visé, <strong>{levelName(mastery.targetLevel)}</strong>.
      {' '}<button type="button" onClick={refreshMastery}>Actualiser la maîtrise</button></p>:
      masteryError?<p className="hint">Maîtrise indisponible pour le moment ; la structure reste utilisable.{' '}
        <button type="button" onClick={refreshMastery}>Réessayer</button></p>:null}
    {loading&&<p role="status">Chargement de la structure…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p>
      <button type="button" disabled={busy} onClick={()=>{setLoading(true);setLoadError('');setError('');setReload(n=>n+1);}}>Recharger la structure</button></>}
    {!loading&&!loadError&&<>
      {orderedChildren(nodes,courseId).length===0&&<p>Aucun module pour le moment.</p>}
      {tree(courseId)}
      <button type="button" disabled={busy||Boolean(editor)} onClick={()=>begin('module',courseId,courseName)}>Ajouter un module</button>
      {form(courseId)}
    </>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </section>;
}
