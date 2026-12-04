import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest,DomainApiError} from '../domains/domain-model';
import {nodeLabels,type TreeNode,type TreeResponse} from './tree-model';
import './archive-preview.css';

type Kind=TreeNode['kind'];
type Crumb={id:string;kind:Kind;name:string};
type Entry=Crumb&{path:Crumb[]};
type Preview={status:'structural_preview';target:Entry;descendants:Entry[];counts:Record<Kind,number>};
type Catalog={phase:'loading'|'limited'}|{phase:'error';message:string}|{phase:'ready';items:Entry[]};
const kinds=Object.keys(nodeLabels) as Kind[];
const plurals:Record<Kind,string>={domain:'Domaines',course:'Cours',module:'Modules',chapter:'Chapitres',section:'Sections',notion:'Notions'};
const identity=(item:Crumb)=>item.kind+':'+item.id;
const pathLabel=(path:Crumb[])=>path.map(item=>item.name).join(' › ');
const norm=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('fr').replace(/\s+/gu,' ');
const pickerPath='/api/library-move-preview'; // A complete, independently bounded choice catalog; never the ordinary tree.
const previewPath='/api/library-archive-preview';

function choices(roots:TreeNode[]){
  const entries:Entry[]=[];
  function walk(nodes:TreeNode[],trail:Crumb[]){
    for(const {id,kind,name,children} of nodes){
      const path=[...trail,{id,kind,name}];
      entries.push({id,kind,name,path});walk(children,path);
    }
  }
  walk(roots,[]);return entries;
}
function labels(entries:Entry[]){
  const names=new Map<string,number>(),prefixes=new Map<string,number>();
  const labelKey=(item:Entry)=>item.kind+':'+norm(item.name);
  for(const entry of entries){
    const same=labelKey(entry),ref=same+'/'+entry.id.slice(0,8);
    names.set(same,(names.get(same)??0)+1);prefixes.set(ref,(prefixes.get(ref)??0)+1);
  }
  return entries.map(item=>{
    const same=labelKey(item),short=item.id.slice(0,8);
    const ref=prefixes.get(same+'/'+short)===1?short:item.id;
    return {item,label:nodeLabels[item.kind]+((names.get(same)??0)>1?' · Réf. '+ref:'')+' : '+pathLabel(item.path)};
  });
}
function errorText(cause:unknown){
  switch(cause instanceof DomainApiError?cause.code:undefined){
    case 'ARCHIVE_PREVIEW_TARGET_NOT_FOUND':return 'Cet élément n’est plus disponible. Recharge les choix.';
    case 'ARCHIVE_PREVIEW_CHANGED':case 'MOVE_PREVIEW_CHANGED':
      return 'La bibliothèque a changé. Recharge les choix puis demande un nouvel aperçu.';
    case 'ARCHIVE_PREVIEW_TREE_LIMIT':case 'MOVE_PREVIEW_TREE_LIMIT':
      return 'La bibliothèque dépasse la limite de calcul. Aucun aperçu partiel n’est affiché.';
    case 'ARCHIVE_PREVIEW_BUSY':case 'MOVE_PREVIEW_BUSY':return 'La bibliothèque est momentanément occupée. Réessaie.';
    default:return 'Impossible de vérifier l’impact structurel. Aucune modification n’a été faite.';
  }
}
function checked(value:Preview,choice:Entry){
  const validEntry=(item:Entry)=>item&&typeof item.id==='string'&&kinds.includes(item.kind)&&typeof item.name==='string'
    &&Array.isArray(item.path)&&item.path.length>0&&item.path.length<=kinds.length
    &&item.path.every(part=>part&&typeof part.id==='string'&&kinds.includes(part.kind)&&typeof part.name==='string')
    &&identity(item.path.at(-1)!)===identity(item);
  if(value?.status!=='structural_preview'||!validEntry(value.target)||identity(value.target)!==identity(choice)
    ||!Array.isArray(value.descendants)||value.descendants.length>500||!value.counts)return false;
  const targetPath=value.target.path.map(identity),used=new Set<string>();
  const counts=Object.fromEntries(kinds.map(kind=>[kind,0])) as Record<Kind,number>;
  for(const child of value.descendants){
    if(!validEntry(child)||child.path.length<=targetPath.length||targetPath.some((part,index)=>part!==identity(child.path[index]!))
      ||used.has(identity(child)))return false;
    used.add(identity(child));counts[child.kind]++;
  }
  return kinds.every(kind=>value.counts[kind]===counts[kind]);
}

export function ArchivePreview(){
  const prefix=useId();
  const [open,setOpen]=useState(false),[reload,reloadCatalog]=useState(0),[catalog,setCatalog]=useState<Catalog>({phase:'loading'});
  const [selected,setSelected]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[pending,setPending]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setCatalog({phase:'loading'});
    void domainRequest<TreeResponse>(pickerPath,controller.signal).then(result=>{
      if(result?.parentScope!==null||!Array.isArray(result.roots)||typeof result.truncated!=='boolean')throw new Error('Choix invalides');
      if(!controller.signal.aborted)setCatalog(result.truncated?{phase:'limited'}:{phase:'ready',items:choices(result.roots)});
    }).catch(cause=>{
      if(!controller.signal.aborted)setCatalog(cause instanceof DomainApiError&&cause.code==='MOVE_PREVIEW_TREE_LIMIT'
        ?{phase:'limited'}:{phase:'error',message:errorText(cause)});
    });
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  const choice=catalog.phase==='ready'?catalog.items.find(item=>identity(item)===selected):undefined;
  function clear(){
    request.current?.abort();request.current=null;setPending(false);setPreview(null);setError('');
  }
  async function inspect(){
    if(!choice||request.current)return;
    const controller=new AbortController();request.current=controller;setPending(true);setPreview(null);setError('');
    const query=new URLSearchParams({kind:choice.kind,id:choice.id});
    try{
      const data=await domainRequest<Preview>(previewPath+'?'+query,controller.signal);
      if(!checked(data,choice))throw new Error('Aperçu inattendu');
      if(!controller.signal.aborted&&request.current===controller)setPreview(data);
    }catch(cause){
      if(!controller.signal.aborted&&request.current===controller)setError(errorText(cause));
    }finally{
      if(request.current===controller){request.current=null;setPending(false);}
    }
  }
  return <details className="panel tree-panel archive-preview" onToggle={event=>{
    const expanded=event.currentTarget.open;
    setOpen(expanded);
    if(!expanded){clear();setCatalog({phase:'loading'});setSelected('');}
  }}>
    <summary>Aperçu du retrait</summary>
    {open&&<section aria-label="Prévisualisation du retrait" className="archive-preview-body">
      <p>Cet aperçu montre uniquement l’élément choisi et ses descendants. Il ne fait aucun retrait ni archivage.</p>
      <p className="assist-note">Les fichiers importés et les comptes ne sont pas modifiés. Les liens, les tags et les autres dépendances ne sont pas évalués ici.</p>
      {catalog.phase==='loading'&&<p role="status">Chargement des choix…</p>}
      {catalog.phase==='limited'&&<p role="status">La bibliothèque dépasse la limite de calcul ou est incomplète. Aucun aperçu partiel n’est affiché.</p>}
      {catalog.phase==='error'&&<p role="alert" className="notice notice-error">{catalog.message}</p>}
      {catalog.phase!=='loading'&&<button type="button" className="secondary" onClick={()=>{clear();setCatalog({phase:'loading'});reloadCatalog(value=>value+1);}}>Recharger les choix</button>}
      {catalog.phase==='ready'&&(catalog.items.length?<>
        <label className="field" htmlFor={prefix+'item'}>Élément concerné</label>
        <select id={prefix+'item'} value={choice?selected:''} onChange={event=>{clear();setSelected(event.currentTarget.value);}}>
          <option value="">Choisir un élément de la bibliothèque</option>
          {labels(catalog.items).map(({item,label})=><option key={identity(item)} value={identity(item)}>{label}</option>)}
        </select>
        {selected&&!choice&&<p role="status">L’élément sélectionné n’est plus présent. Choisis-en un autre.</p>}
        {choice&&<p className="assist-note">Élément sélectionné : {pathLabel(choice.path)}</p>}
        <button type="button" className="primary" disabled={!choice||pending} onClick={()=>void inspect()}>Prévisualiser le retrait</button>
      </>:<p>Aucun élément dans la bibliothèque.</p>)}
      {pending&&<p role="status">Vérification de l’impact structurel…</p>}
      {error&&<p role="alert" className="notice notice-error">{error}</p>}
      {preview&&<section className="notice archive-preview-body" aria-label="Impact structurel">
        <h3>Impact structurel</h3>
        <p><strong>{nodeLabels[preview.target.kind]} :</strong> {pathLabel(preview.target.path)}</p>
        <p role="status">{preview.descendants.length===0?'Aucun descendant.':
          preview.descendants.length+' élément'+(preview.descendants.length===1?' descendant.':'s descendants.')}</p>
        {preview.descendants.length>0&&<>
          <ul aria-label="Nombre de descendants par type">
            {kinds.filter(kind=>preview.counts[kind]>0).map(kind=><li key={kind}>{plurals[kind]} : {preview.counts[kind]}</li>)}
          </ul>
          <details>
            <summary>Voir les éléments descendants</summary>
            <ol aria-label="Chemins des descendants">{preview.descendants.map(item=><li key={identity(item)}>
              <strong>{nodeLabels[item.kind]} :</strong> {pathLabel(item.path)}
            </li>)}</ol>
          </details>
        </>}
        <p>Aucun changement enregistré.</p>
      </section>}
    </section>}
  </details>;
}
