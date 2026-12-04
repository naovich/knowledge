import {useEffect,useMemo,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from '../domains/domain-model';
import {hierarchy,identity,matchesTarget,type NotionTarget} from '../domains/notion-links-model';
import {TypedGraphLink} from '../knowledge-graph/TypedGraph';
import './relation-map.css';

type Scope={domainId?:string;courseId?:string;sectionId?:string;notionId?:string};
type MapNode=Omit<NotionTarget,'sources'>;
type MapData={nodes:MapNode[];edges:{id:string;a:string;b:string}[];truncated:boolean};
type Result={data:MapData}|{error:string}|null;
const scopeKeys=['domainId','courseId','sectionId','notionId'] as const;
export function mapSearch(input:Record<string,unknown>):Scope {
  // Retain every supplied string (even malformed values). The API must reject a
  // stale or invalid scope rather than silently showing another context.
  return Object.fromEntries(scopeKeys.filter(key=>typeof input[key]==='string').map(key=>[key,input[key]])) as Scope;
}

export function RelationMapLink({scope,label='Cartographie des notions'}:{scope:Scope;label?:string}){
  return <Link className="text-button" to="/notion-map" search={scope}>{label}</Link>;
}
const context=(node:MapNode)=>hierarchy({...node,sources:[]});
function cellOrder(nodes:MapNode[],edges:MapData['edges'],preferred?:string){
  const rank=new Map(nodes.map((node,index)=>[node.notionId,index]));
  const indexed=new Map(nodes.map(node=>[node.notionId,node]));
  const adjacency=new Map<string,string[]>();
  for(const {a,b} of edges){
    if(!indexed.has(a)||!indexed.has(b))continue;
    adjacency.set(a,[...adjacency.get(a)??[],b]);
    adjacency.set(b,[...adjacency.get(b)??[],a]);
  }
  const visited=new Set<string>(),ordered:MapNode[]=[];
  for(const root of [preferred,...nodes.map(node=>node.notionId)]){
    if(!root||visited.has(root)||!indexed.has(root))continue;
    visited.add(root);
    const queue=[root];
    for(let i=0;i<queue.length;i++){
      const id=queue[i]!;
      ordered.push(indexed.get(id)!);
      const neighbors=(adjacency.get(id)??[]).slice().sort((a,b)=>(rank.get(a)??0)-(rank.get(b)??0));
      for(const other of neighbors)if(!visited.has(other)){visited.add(other);queue.push(other);}
    }
  }
  return ordered;
}

function MapFigure({nodes,edges,active,onSelect}:{nodes:MapNode[];edges:MapData['edges'];active:string;onSelect:(value:string)=>void}){
  const columns=Math.max(1,Math.min(5,Math.ceil(Math.sqrt(nodes.length))));
  const rows=Math.ceil(nodes.length/columns);
  const position=(index:number)=>({x:100+(index%columns)*200,y:56+Math.floor(index/columns)*112});
  const positions=new Map(nodes.map((node,index)=>[node.notionId,position(index)]));
  return <figure className="relation-figure" aria-labelledby="graph-caption">
    <figcaption id="graph-caption">Notions et liens simples. La liste sous le graphe permet la même navigation au clavier.</figcaption>
    <div className="relation-scroll">
      <svg width={columns*200} height={rows*112} viewBox={'0 0 '+columns*200+' '+rows*112} aria-hidden="true">
        <g>{edges.map(edge=>{
          const a=positions.get(edge.a),b=positions.get(edge.b);
          return a&&b?<line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
            className={edge.a===active||edge.b===active?'highlight':''}/>:null;
        })}</g>
        <g>{nodes.map((node,index)=>{
          const {x,y}=position(index),name=node.name;
          return <g key={node.notionId} transform={'translate('+x+' '+y+')'} onClick={()=>onSelect(node.notionId)}
            className={node.notionId===active?'map-node selected':'map-node'}>
            <title>{name} · {context(node)}</title>
            <rect x={-82} y={-21} rx={10} width={164} height={42}/>
            <text textAnchor="middle" dominantBaseline="middle">{name.length>20?name.slice(0,19)+'…':name}</text>
          </g>;
        })}</g>
      </svg>
    </div>
  </figure>;
}

export function RelationMap({scope}:{scope:Scope}){
  const search=new URLSearchParams(scopeKeys.flatMap(key=>scope[key]===undefined?[]:[[key,scope[key]] as [string,string]])).toString();
  const [result,setResult]=useState<Result>(null),[reload,setReload]=useState(0);
  const [active,setActive]=useState(scope.notionId??''),[filter,setFilter]=useState('');
  useEffect(()=>{
    const abort=new AbortController();
    setResult(null);setActive(new URLSearchParams(search).get('notionId')??'');setFilter('');
    void domainRequest<MapData>('/api/notion-map'+(search?'?'+search:''),abort.signal)
      .then(data=>{if(!abort.signal.aborted)setResult({data});})
      .catch(error=>{if(!abort.signal.aborted)setResult({error:error instanceof Error?error.message:'Impossible de charger la cartographie.'});});
    return ()=>abort.abort();
  },[search,reload]);
  const data=result&&'data'in result?result.data:undefined;
  const nodes=useMemo(()=>data?cellOrder(data.nodes,data.edges,scope.notionId):[],[data,scope.notionId]);
  const selected=nodes.find(node=>node.notionId===active)??nodes[0];
  const direct=new Set(data?.edges.flatMap(({a,b})=>a===selected?.notionId?[b]:b===selected?.notionId?[a]:[]));
  const options=nodes.filter(node=>matchesTarget({...node,sources:[]},filter));
  const name=selected?.name??'';
  return <section className="panel relation-map" aria-labelledby="relation-title">
    <Link to="/domains">Retour aux domaines</Link>
    <h1 id="relation-title">Cartographie des notions</h1>
    <p>Les traits montrent les liens simples enregistrés entre les notions.</p>
    <TypedGraphLink scope={scope}/>
    {scope.domainId&&<RelationMapLink scope={{}} label="Voir toute la bibliothèque"/>}
    {!result&&<p role="status">Chargement de la cartographie…</p>}
    {result&&'error'in result&&<div role="alert"><p>{result.error}</p><button className="secondary" type="button" onClick={()=>setReload(n=>n+1)}>Réessayer</button></div>}
    {data&&data.truncated&&<p className="notice" role="status">Affichage limité. Ouvre la cartographie d’un cours ou d’une notion pour voir un périmètre plus précis.</p>}
    {data&&data.edges.length===0&&<p className="notice">Aucun lien simple dans ce contexte. Ouvre une notion pour créer un lien.</p>}
    {data&&nodes.length>0&&<>
      <MapFigure nodes={nodes} edges={data.edges} active={selected?.notionId??''} onSelect={setActive}/>
      {selected&&<aside className="relation-selection" aria-live="polite">
        <h2>{name}</h2><p>{context(selected)}</p>
        <p>{direct.size===0?'Aucun lien direct dans cette vue.':direct.size===1?'1 lien direct dans cette vue.':direct.size+' liens directs dans cette vue.'}</p>
        <Link className="primary" to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={identity(selected)}>Ouvrir cette notion</Link>
        {selected.notionId!==scope.notionId&&<RelationMapLink scope={identity(selected)} label="Centrer sur cette notion"/>}
      </aside>}
      <label htmlFor="notion-map-search">Filtrer les notions affichées dans la liste</label>
      <input id="notion-map-search" type="search" value={filter} onChange={event=>setFilter(event.currentTarget.value)}/>
      {options.length===0&&<p>Aucune notion ne correspond à la recherche.</p>}
      <ul className="relation-list" aria-label="Notions représentées">
        {options.map(node=><li key={node.notionId}>
          <button type="button" className="secondary" aria-pressed={selected?.notionId===node.notionId}
            onClick={()=>setActive(node.notionId)}><strong>{node.name}</strong><small>{context(node)}</small>
            {direct.has(node.notionId)&&<small>Lien direct avec la notion sélectionnée</small>}</button>
        </li>)}
      </ul>
    </>}
  </section>;
}
