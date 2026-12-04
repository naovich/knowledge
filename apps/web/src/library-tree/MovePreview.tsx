import {useEffect,useRef,useState} from 'react';
import {domainRequest,DomainApiError} from '../domains/domain-model';
import {nodeLabels,type TreeNode,type TreeResponse} from './tree-model';

type Kind=TreeNode['kind'];
type Identity={kind:Kind;id:string};
type Crumb=Identity&{name:string};
type Location={position:number;path:Crumb[]};
type Movement={identity:Identity;before:Location;after:Location};
type Plan=
  |{status:'no_op';identity:Identity;location:Location}
  |{status:'rename_required';identity:Identity;requestedName:string;destinationPath:Crumb[];conflicts:Crumb[]}
  |{status:'planned';moved:Movement[]};
type Result={status:'advisory';plan:Plan}|{status:'rejected';code:string};
type Catalog={kind:'loading'|'truncated'}|{kind:'unavailable';message:string}|{kind:'ready';choices:Choice[]};
const previewEndpoint='/api/library-move-preview';
type Choice=Crumb&{path:Crumb[]};
const parents:Record<Exclude<Kind,'domain'>,Kind>={course:'domain',module:'course',chapter:'module',section:'chapter',notion:'section'};
const key=(entry:Identity)=>entry.kind+':'+entry.id;
const identity=({kind,id}:Identity)=>({kind,id});
const pathLabel=(path:Crumb[])=>path.map(item=>item.name).join(' › ');
const short=(id:string)=>id.slice(0,8);
function catalog(nodes:TreeNode[]){
  const entries:Choice[]=[];
  function walk(items:TreeNode[],trail:Crumb[]){
    for(const {kind,id,name,children} of items){
      const path=[...trail,{kind,id,name}];
      entries.push({kind,id,name,path});
      walk(children,path);
    }
  }
  walk(nodes,[]);return entries;
}
function labels(entries:Choice[]){
  const counts=new Map<string,number>(),normalized=(name:string)=>name.normalize('NFC').trim().toLocaleLowerCase('fr');
  for(const entry of entries){
    const group=entry.kind+':'+normalized(entry.name);
    counts.set(group,(counts.get(group)??0)+1);
  }
  return entries.map(entry=>({entry,text:nodeLabels[entry.kind]+' : '+pathLabel(entry.path)+
    ((counts.get(entry.kind+':'+normalized(entry.name))??0)>1?' · '+short(entry.id):'')}));
}
function rejection(code:string){
  switch(code){
    case 'snapshot_changed':case 'MOVE_PREVIEW_CHANGED':case 'MOVE_PREVIEW_CONFLICT':
      return 'La bibliothèque a changé pendant la prévisualisation. Recharge les choix, puis relance volontairement la prévisualisation.';
    case 'snapshot_truncated':case 'snapshot_too_large':case 'MOVE_PREVIEW_TREE_LIMIT':
      return 'L’arbre complet dépasse la limite de prévisualisation. Aucune projection n’a été produite.';
    case 'source_missing':case 'destination_missing':case 'MOVE_PREVIEW_TARGET_NOT_FOUND':
      return 'L’élément ou la destination n’est plus disponible. Recharge les choix avant de réessayer.';
    case 'MOVE_PREVIEW_BUSY':case 'MOVE_PREVIEW_UNAVAILABLE':
      return 'La prévisualisation est temporairement indisponible. Réessaie.';
    case 'ambiguous_identity':case 'invalid_snapshot':
      return 'La structure de la bibliothèque ne permet pas une prévisualisation fiable.';
    case 'MOVE_PREVIEW_INVALID_REQUEST':case 'invalid_request':case 'incompatible_parent':case 'unexpected_rename':
      return 'Ces choix ne sont plus valides pour cette prévisualisation. Vérifie la destination et le nom.';
    default:return 'Impossible de prévisualiser ce déplacement. Aucun changement n’a été enregistré.';
  }
}
function Paths({movement}:{movement:Movement}){
  return <dl className="move-preview-paths">
    <div><dt>Avant</dt><dd>{pathLabel(movement.before.path)}</dd></div>
    <div><dt>Après, si déplacé</dt><dd>{pathLabel(movement.after.path)}</dd></div>
  </dl>;
}

export function MovePreview(){
  const [open,setOpen]=useState(false),[reload,reloadCatalog]=useState(0),[choices,setChoices]=useState<Catalog>({kind:'loading'});
  const [sourceKey,setSource]=useState(''),[destinationKey,setDestination]=useState(''),[rename,setRename]=useState(''),[renameMode,setRenameMode]=useState(false);
  const [plan,setPlan]=useState<Plan|null>(null),[pending,setPending]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setChoices({kind:'loading'});
    void domainRequest<TreeResponse>(previewEndpoint,controller.signal).then(result=>{
      if(result?.parentScope!==null||!Array.isArray(result.roots)||typeof result.truncated!=='boolean')throw new Error('Choix invalides');
      if(!controller.signal.aborted)setChoices(result.truncated?{kind:'truncated'}:{kind:'ready',choices:catalog(result.roots)});
    }).catch(cause=>{
      if(controller.signal.aborted)return;
      const code=cause instanceof DomainApiError?cause.code:undefined;
      setChoices(code==='MOVE_PREVIEW_TREE_LIMIT'?{kind:'truncated'}:{kind:'unavailable',
        message:code?rejection(code):'Impossible de charger les choix du déplacement.'});
    });
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);

  const entries=choices.kind==='ready'?choices.choices:[];
  const sources=entries.filter(item=>item.kind!=='domain');
  const source=sources.find(item=>key(item)===sourceKey);
  const parentKind=source&&source.kind!=='domain'?parents[source.kind]:null;
  const destinations=entries.filter(item=>item.kind===parentKind);
  const destination=destinations.find(item=>key(item)===destinationKey);
  const sourceMissing=choices.kind==='ready'&&Boolean(sourceKey)&&!source;
  const destinationMissing=choices.kind==='ready'&&Boolean(destinationKey)&&!destination;
  const clean=rename.trim().normalize('NFC');
  const refresh=()=>{
    setPlan(null);setError('');setRenameMode(false);setRename('');reloadCatalog(value=>value+1);
  };
  function changeSource(value:string){
    setSource(value);setDestination('');setRename('');setRenameMode(false);setPlan(null);setError('');
  }
  function changeDestination(value:string){
    setDestination(value);setRename('');setRenameMode(false);setPlan(null);setError('');
  }
  async function submit(){
    if(!source||!destination||request.current||(renameMode&&!clean))return;
    const controller=new AbortController();
    request.current=controller;setPending(true);setError('');setPlan(null);
    try{
      const answer=await domainRequest<Result>(previewEndpoint,controller.signal,'POST',{
        source:identity(source),destination:identity(destination),...(renameMode?{rename:clean}:{}),
      });
      if(controller.signal.aborted)return;
      if(answer.status==='rejected'){setError(rejection(answer.code));return;}
      if(answer.status!=='advisory'||!['planned','no_op','rename_required'].includes(answer.plan?.status))
        throw new Error('Résultat inconnu');
      setPlan(answer.plan);
      setRenameMode(current=>current||answer.plan.status==='rename_required');
    }catch(cause){if(!controller.signal.aborted)setError(rejection(cause instanceof DomainApiError?cause.code:''));}
    finally{if(request.current===controller){request.current=null;setPending(false);}}
  }

  return <details className="panel tree-panel move-preview" onToggle={event=>{
    const expanded=event.currentTarget.open;
    setOpen(expanded);
    if(!expanded){
      request.current?.abort();request.current=null;setPending(false);setPlan(null);setError('');setRenameMode(false);setRename('');
    }
  }}>
    <summary>Prévisualiser un déplacement</summary>
    {open&&<section aria-label="Prévisualisation du déplacement" className="move-preview-body">
      <p>Cette simulation ne déplace, ne réordonne et n’enregistre rien. Elle ne vérifie pas la conservation des liens.</p>
      <p className="assist-note">Choisis un élément (du cours à la notion) et son nouveau parent. Le déplacement des domaines et le changement d’ordre au sein d’un même parent ne sont pas proposés ici.</p>
      {choices.kind==='loading'&&<p role="status">Chargement de l’arbre global…</p>}
      {choices.kind==='truncated'&&<p role="status">L’arbre global est incomplet ou dépasse la limite. La prévisualisation est indisponible.</p>}
      {choices.kind==='unavailable'&&<p role="alert">{choices.message}</p>}
      {choices.kind!=='loading'&&<button type="button" className="secondary" disabled={pending} onClick={refresh}>Recharger les choix</button>}
      {choices.kind==='ready'&&(sources.length===0?<p>Aucun élément déplaçable dans la bibliothèque.</p>:
        <form className="move-preview-body" onSubmit={event=>{event.preventDefault();void submit();}}>
          <label className="field">Élément à déplacer
            <select value={source?sourceKey:''} disabled={pending} onChange={event=>changeSource(event.currentTarget.value)}>
              <option value="">Choisir un élément</option>
              {labels(sources).map(({entry,text})=><option key={key(entry)} value={key(entry)}>{text}</option>)}
            </select>
          </label>
          {sourceMissing&&<p role="status">L’élément sélectionné n’est plus présent. Choisis-en un autre.</p>}
          <label className="field">Destination
            <select value={destination?destinationKey:''} disabled={pending||destinations.length===0} onChange={event=>changeDestination(event.currentTarget.value)}>
              <option value="">Choisir un parent</option>
              {labels(destinations).map(({entry,text})=><option key={key(entry)} value={key(entry)}>{text}</option>)}
            </select>
          </label>
          {destinationMissing&&source&&<p role="status">La destination sélectionnée n’est plus présente. Choisis-en une autre.</p>}
          {renameMode&&<label className="field">Nom distinct dans la destination
            <input maxLength={160} value={rename} disabled={pending} onChange={event=>{
              setRename(event.currentTarget.value);setError('');if(plan?.status!=='rename_required')setPlan(null);
            }}/>
          </label>}
          <button type="submit" className="primary" disabled={!source||!destination||pending||(renameMode&&!clean)}>
            {renameMode?'Prévisualiser avec ce nom':'Prévisualiser le déplacement'}
          </button>
        </form>)}
      {pending&&<p role="status">Calcul de la prévisualisation…</p>}
      {error&&<p className="notice notice-error" role="alert">{error}</p>}
      {plan?.status==='rename_required'&&<div className="notice notice-warning">
        <p>Le nom « {plan.requestedName} » existe déjà dans {pathLabel(plan.destinationPath)}. Choisis un autre nom et relance la prévisualisation.</p>
        <ul>{plan.conflicts.map(item=><li key={key(item)}>{item.name} · {short(item.id)}</li>)}</ul>
      </div>}
      {plan?.status==='no_op'&&<p role="status">Aucun déplacement envisagé : {pathLabel(plan.location.path)} est déjà à cette destination.</p>}
      {plan?.status==='planned'&&plan.moved[0]&&<section className="notice move-preview-result" aria-label="Résultat indicatif">
        <h3>Résultat indicatif</h3>
        <p>Aucun changement enregistré. Éléments descendants concernés : {plan.moved.length-1}.</p>
        <Paths movement={plan.moved[0]}/>
        {plan.moved.length>1&&<details>
          <summary>Voir les chemins des descendants</summary>
          <ul>{plan.moved.slice(1).map(item=><li key={key(item.identity)}><Paths movement={item}/></li>)}</ul>
        </details>}
      </section>}
    </section>}
  </details>;
}
