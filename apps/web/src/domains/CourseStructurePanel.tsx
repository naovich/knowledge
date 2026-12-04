import {structuralNameOptions} from './structure-transfer-labels';
import {StructureDraftScope,structuralPath} from './structure-draft-safety';
import {TargetAttachmentsPanel} from '../source-attachments/Panels';
import {TagTargetTitle,useTagNavigation} from './TagNavigation';
import { useCallback,useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent,type ReactNode } from 'react';
import {ContentTags} from './TagPanels';
import { StructureTransferDraft } from './StructureTransferDraft';
import { NotionPanel } from './NotionPanel';
import { HierarchyEditor } from './HierarchyEditor';
import { preserveNewerNodeEdits,type EditableElement } from './element-edit-model';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import { addStructureNode,listStructure,neighboringOrder,nextStructureKind,orderedChildren,saveStructureOrder,structureLabels,structureNameError,type StructureFields,type StructureKind,type StructureNode } from './structure-model';

const blank:StructureFields={name:'',description:'',goal:''};
const label=(kind:StructureKind)=>structureLabels[kind];
const lower=(kind:StructureKind)=>label(kind).toLocaleLowerCase('fr');
const indefinite=(kind:StructureKind)=>kind==='section'?'une section':'un '+lower(kind);
const failure=(error:unknown)=>error instanceof Error?error.message:'La structure est momentanément inaccessible.';

export function CourseStructurePanel({domainId,courseId,courseName}:{domainId:string;courseId:string;courseName:string}){
  const id=useId();
  const [nodes,setNodes]=useState<StructureNode[]>([]),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [loadError,setLoadError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const draftNodes=useRef(new Map<symbol,string>()),[,refreshDrafts]=useState(0);
  const latestNodes=useRef(nodes);
  useLayoutEffect(()=>{latestNodes.current=nodes;},[nodes]);
  const reportDraft=useCallback((token:symbol,nodeId:string,blocked:boolean)=>{
    if(blocked)draftNodes.current.set(token,nodeId);
    else draftNodes.current.delete(token);
    refreshDrafts(n=>n+1);
  },[]);
  const receiveStructure=useCallback((next:StructureNode[])=>{
    const current=new Map(latestNodes.current.map(node=>[node.id,node]));
    const remote=new Map(next.map(node=>[node.id,node]));
    const anchored=Array.from(draftNodes.current.values()).every(nodeId=>
      structuralPath(current,nodeId).join('/')===structuralPath(remote,nodeId).join('/'));
    if(!anchored){
      setLoadError('Une branche a changé ailleurs. Termine les modifications locales en cours, puis recharge la structure.');
      return;
    }
    setNodes(previous=>preserveNewerNodeEdits(previous,next));
  },[]);
  const [transfer,setTransfer]=useState<string|null>(null);
  const transferButtons=useRef(new Map<string,HTMLButtonElement>()),restoreTransferFocus=useRef<string|null>(null);
  const heading=useRef<HTMLHeadingElement|null>(null);
  useEffect(()=>{
    if(transfer!==null||loading||!restoreTransferFocus.current)return;
    const button=transferButtons.current.get(restoreTransferFocus.current);
    (button??heading.current)?.focus();
    restoreTransferFocus.current=null;
  },[transfer,loading,loadError,nodes]);
  const [sectionOpen,setSectionOpen]=useState<string|null>(null),[visitedSections,setVisitedSections]=useState<ReadonlySet<string>>(()=>new Set());
  const tagged=useTagNavigation()?.target;
  useEffect(()=>{
    const section=tagged?.context.section?.id;
    if(tagged?.kind==='notion'&&tagged.context.course?.id===courseId&&section){
      setSectionOpen(section);setVisitedSections(current=>new Set([...current,section]));
    }
  },[tagged,courseId]);
  const [editing,setEditing]=useState<string|null>(null),[edited,setEdited]=useState<ReadonlySet<string>>(()=>new Set());
  const [editor,setEditor]=useState<{kind:StructureKind;parentId:string;parentName:string}|null>(null);
  const [draft,setDraft]=useState<StructureFields>(blank),[attempted,setAttempted]=useState(false),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null),nameInput=useRef<HTMLInputElement|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void listStructure(domainId,courseId,abort.signal)
      .then(result=>{if(!abort.signal.aborted){receiveStructure(result);setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(failure(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[domainId,courseId,reload,receiveStructure]);
  useEffect(()=>()=>{request.current?.abort();},[]);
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
    if(request.current||loading||loadError||transfer!==null)return;
    const change=neighboringOrder(nodes,node.parentId,node.id,direction);
    if(!change)return;
    const abort=new AbortController();
    request.current=abort;setBusy(true);setError('');setNotice('');
    try{
      const next=await saveStructureOrder(domainId,courseId,node.parentId,change,abort.signal);
      if(!abort.signal.aborted){
        receiveStructure(next);
        setNotice('Ordre enregistré.');
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='STALE_ORDER'){
        // Do not reapply an order based on a snapshot another editor changed.
        setError('L’ordre a changé dans une autre session. Aucun déplacement n’a été appliqué.');
        try{
          const remote=await listStructure(domainId,courseId,abort.signal);
          if(!abort.signal.aborted)receiveStructure(remote);
        }catch{
          if(!abort.signal.aborted)setLoadError('Impossible de recharger l’ordre. Recharge la structure avant un nouveau déplacement.');
        }
      }else setError(failure(cause));
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  const nodesById=new Map(nodes.map(node=>[node.id,node]));
  function destinationsFor(source:StructureNode){
    if(source.kind==='module')return [];
    const kind=source.kind==='chapter'?'module':'chapter';
    const choices=nodes.filter(node=>node.kind===kind&&node.id!==source.parentId).map(node=>{
      const parent=nodesById.get(node.parentId);
      return {id:node.id,label:(parent?parent.name+' → ':'')+node.name};
    });
    return structuralNameOptions(choices);
  }
  function canTransfer(nodeId:string){
    return !Array.from(draftNodes.current.values()).some(owner=>
      structuralPath(nodesById,owner).includes(nodeId));
  }
  const transferGate='Termine les modifications en cours dans cette branche avant de la déplacer. Ferme aussi les éditeurs de notion ouverts.';
  function startTransfer(nodeId:string){
    if(!canTransfer(nodeId)){setNotice('');setError(transferGate);return;}
    setTransfer(nodeId);setError('');setNotice('');
  }
  const transferSource=transfer?nodesById.get(transfer):undefined;
  function finishTransfer(){
    restoreTransferFocus.current=transfer;
    setTransfer(null);
  }
  function refreshStructure(){
    setLoading(true);setLoadError('');setError('');setReload(n=>n+1);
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
        return <li key={node.id} className="domains-structure-node" inert={transfer===node.id}>
          <StructureDraftScope nodeId={node.id} report={reportDraft}>
          <div className="domains-structure-summary">
            <TagTargetTitle as="strong" kind={node.kind} id={node.id}>{identity}</TagTargetTitle>
            <div className="domains-actions">
              <button type="button" disabled={busy||loading||Boolean(loadError)||transfer!==null||index===0} aria-label={'Monter '+identity} onClick={()=>void move(node,-1)}>Monter</button>
              <button type="button" disabled={busy||loading||Boolean(loadError)||transfer!==null||index===siblings.length-1} aria-label={'Descendre '+identity} onClick={()=>void move(node,1)}>Descendre</button>
              {destinationsFor(node).length>0&&<button type="button" disabled={busy||loading||Boolean(loadError)||Boolean(editor)||transfer!==null}
                aria-disabled={!canTransfer(node.id)}
                ref={button=>{if(button)transferButtons.current.set(node.id,button);else transferButtons.current.delete(node.id);}}
                aria-label={'Déplacer '+node.name+' dans ce cours'}
                onClick={()=>startTransfer(node.id)}>Déplacer</button>}
            </div>
          </div>
          <ContentTags target={{kind:node.kind,id:node.id,domainId,courseId,label:identity}} names={{courses:{[courseId]:courseName}}}/>
          {node.description&&<p>{node.description}</p>}
          <TargetAttachmentsPanel target={{kind:node.kind,domainId,courseId,id:node.id}}/>
          {node.goal&&<p><strong>Objectif :</strong> {node.goal}</p>}
          <button type="button" aria-expanded={editing===node.id} aria-controls={id+'edit-'+node.id}
            onClick={()=>{setEdited(current=>new Set([...current,node.id]));setEditing(current=>current===node.id?null:node.id);}}>
            {editing===node.id?'Masquer l’édition':'Modifier '+(node.kind==='section'?'la section':'le '+lower(node.kind))}
          </button>
          <div id={id+'edit-'+node.id} hidden={editing!==node.id}>
            {edited.has(node.id)&&<HierarchyEditor element={node} domainId={domainId} courseId={courseId} nodeId={node.id} onUpdated={updateNode}/>}
          </div>
          {node.kind==='section'&&<>
            <button type="button" aria-expanded={sectionOpen===node.id} aria-controls={id+'notions-'+node.id}
              onClick={()=>{setVisitedSections(current=>new Set([...current,node.id]));setSectionOpen(current=>current===node.id?null:node.id);}}>
              {sectionOpen===node.id?'Masquer les notions':'Voir les notions de la section'}
            </button>
            <div id={id+'notions-'+node.id} hidden={sectionOpen!==node.id}>
              {visitedSections.has(node.id)&&<NotionPanel domainId={domainId} courseId={courseId} sectionId={node.id} sectionName={node.name}/>}
            </div>
          </>}
          {child&&<>
            {tree(node.id)}
            <button type="button" disabled={busy||loading||Boolean(loadError)||Boolean(editor)||transfer!==null} onClick={()=>begin(child,node.id,identity)}>Ajouter {indefinite(child)}</button>
            {form(node.id)}
          </>}
          </StructureDraftScope>
        </li>;
      })}
    </ol>;
  }

  return <section className="domains-structure" aria-labelledby={id+'heading'}>
    <h5 id={id+'heading'} ref={heading} tabIndex={-1}>Structure du cours « {courseName} »</h5>
    {loading&&<p role="status">Chargement de la structure…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p>
      <button type="button" disabled={busy} onClick={refreshStructure}>Recharger la structure</button></>}
    {!loading&&!loadError&&<>
      {orderedChildren(nodes,courseId).length===0&&<p>Aucun module pour le moment.</p>}
      {transferSource&&<StructureTransferDraft key={transferSource.id} id={id+'transfer'} domainId={domainId} courseId={courseId}
        source={transferSource} destinations={destinationsFor(transferSource)} onCancel={finishTransfer}
        canSubmit={()=>canTransfer(transferSource.id)} blockMessage={transferGate}
        onSaved={next=>{receiveStructure(next);finishTransfer();setNotice('Déplacement enregistré.');}}
        onStale={()=>{finishTransfer();refreshStructure();setNotice('La structure a changé ailleurs. Prépare un nouvel aperçu après le rechargement.');}}/>}
    </>}
    {tree(courseId)}
    {!loading&&!loadError&&<>
      <button type="button" disabled={busy||Boolean(editor)||transfer!==null} onClick={()=>begin('module',courseId,courseName)}>Ajouter un module</button>
      {form(courseId)}
    </>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </section>;
}
