import {useEffect,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {listStructure,type StructureNode} from '../domains/structure-model';
import {formatDay,localAfter,phase,readPlans,reasons,targetKey,type ReviewPlan} from '../study-reviews/model';
import type {Scope,TreeNode,TreeResponse} from './tree-model';

type State={kind:'loading'|'failure'}|{kind:'ready';plans:ReviewPlan[];structures:StructureNode[]};
type Item={plan:ReviewPlan;name:string;trail:string[]};

function sectionTrail(sectionId:string,courseId:string,structures:StructureNode[]):string[]|null{
  // IDs may repeat across levels, so always follow the expected hierarchy kinds.
  const section=structures.find(node=>node.kind==='section'&&node.id===sectionId);
  const chapter=section&&structures.find(node=>node.kind==='chapter'&&node.id===section.parentId);
  const module=chapter&&structures.find(node=>node.kind==='module'&&node.id===chapter.parentId&&node.parentId===courseId);
  return section&&chapter&&module?[module.name,chapter.name,section.name]:null;
}

function treeItems(roots:TreeNode[],plans:ReviewPlan[],structures:StructureNode[],scope:Scope){
  const keyed=new Map(plans.filter(plan=>plan.available).map(plan=>[targetKey(plan.target),plan]));
  const items:Item[]=[];
  function walk(nodes:TreeNode[],trail:string[]){
    for(const node of nodes){
      if(node.kind!=='notion'){walk(node.children,[...trail,node.name]);continue;}
      if(!node.courseId||!node.sectionId)continue;
      const plan=keyed.get(targetKey({domainId:node.domainId,courseId:node.courseId,sectionId:node.sectionId,notionId:node.id}));
      if(!plan)continue;
      const ancestry=scope.nodeId?sectionTrail(node.sectionId,node.courseId,structures):trail;
      if(!ancestry)continue;
      const fullTrail=scope.nodeId?[plan.domainName,plan.courseName,...ancestry]:scope.courseId?[plan.domainName,...ancestry]:ancestry;
      items.push({plan,name:node.name,trail:fullTrail});
    }
  }
  walk(roots,[]);
  return items.sort((a,b)=>a.plan.dueDate.localeCompare(b.plan.dueDate)||a.trail.join(' ').localeCompare(b.trail.join(' '),'fr')
    ||a.name.localeCompare(b.name,'fr')||a.plan.id.localeCompare(b.plan.id));
}

export function TreeReviews({tree,scope}:{tree:TreeResponse;scope:Scope}){
  const [state,setState]=useState<State>({kind:'loading'}),[load,setLoad]=useState(0);
  const [today,setToday]=useState(()=>localAfter(0));
  const {domainId,courseId,nodeId}=scope;
  useEffect(()=>{
    const refresh=()=>setToday(localAfter(0));
    const timer=setInterval(refresh,60_000);
    window.addEventListener('focus',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    setState({kind:'loading'});
    void Promise.all([
      readPlans(controller.signal),
      domainId&&courseId&&nodeId?listStructure(domainId,courseId,controller.signal):Promise.resolve([]),
    ]).then(([result,structures])=>{
      if(!controller.signal.aborted)setState({kind:'ready',plans:result.plans,structures});
    }).catch(()=>{if(!controller.signal.aborted)setState({kind:'failure'});});
    return ()=>controller.abort();
  },[domainId,courseId,nodeId,load]);
  const due=state.kind==='ready'?treeItems(tree.roots,state.plans,state.structures,scope).filter(({plan})=>plan.dueDate<=today):[];
  return <section className="panel tree-panel tree-reviews" aria-labelledby="notions-a-revoir">
    <h2 id="notions-a-revoir">Notions à revoir</h2>
    <p>Le planning de révision fournit les échéances. La fragilité n’est pas évaluée dans ce pilote : apparaître ici ne signifie pas qu’une notion est mal maîtrisée.</p>
    {tree.truncated&&<p className="notice notice-warning">La liste suit la partie chargée de l’arbre. Ouvre la branche voulue pour vérifier ses révisions.</p>}
    {state.kind==='loading'&&<p role="status">Chargement des échéances…</p>}
    {state.kind==='failure'&&<div className="notice notice-error"><p role="alert">Impossible de vérifier les échéances dans ce périmètre.</p>
      <button className="secondary" type="button" onClick={()=>setLoad(value=>value+1)}>Réessayer les échéances</button></div>}
    {state.kind==='ready'&&(due.length>0?<ol className="tree-review-list" aria-label="Révisions dues dans cet arbre">
      {due.map(({plan,name,trail})=><li key={plan.id}>
        <div><h3>{name}</h3><p className="assist-note">{trail.join(' › ')}</p>
          <p><strong>{phase(plan.dueDate,today)}</strong> · <time dateTime={plan.dueDate}>{formatDay(plan.dueDate)}</time> · {reasons[plan.reason]}</p>
        </div>
        <Link className="secondary" to="/domains/$domainId/courses/$courseId/read"
          params={{domainId:plan.target.domainId,courseId:plan.target.courseId}}
          search={{section:plan.target.sectionId,notion:plan.target.notionId}}
          aria-label={'Ouvrir '+name+' dans '+trail.join(' › ')}>Ouvrir la notion</Link>
      </li>)}
    </ol>:<p>Aucune révision due pour les notions affichées dans ce périmètre.</p>)}
  </section>;
}
