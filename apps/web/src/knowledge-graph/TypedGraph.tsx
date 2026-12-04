import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {domainRequest} from '../domains/domain-model';
import {hierarchy,identity,type NotionTarget} from '../domains/notion-links-model';
import {relationLabels,relationSentence,type RelationType} from '../typed-relations/typed-relation-model';
import {CreateGraphNode} from './CreateGraphNode';
import type {Notion,NotionScope} from '../domains/notion-model';
import {GraphRelationEvidence} from './GraphRelationEvidence';
import {GraphNodeSources} from './GraphNodeSources';
import './typed-graph.css';

export const typedGraphRoute='/knowledge-graph' as const;
const scopeKeys=['domainId','courseId','sectionId','notionId'] as const;
type Scope=Partial<Record<typeof scopeKeys[number],string>>;
type Query=Scope&{type?:string};
type Node=Omit<NotionTarget,'sources'>;
type Edge={id:string;from:string;to:string;type:RelationType;directed:boolean;rationale:string};
type Graph={nodes:Node[];edges:Edge[];truncated:boolean};
type Result={query:string;value:Graph}|{query:string;error:string};
const notionRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId' as const;
const types=Object.keys(relationLabels) as RelationType[];
const shortType:Record<RelationType,string>={prerequisite:'PR',dependency:'DÉ',contradiction:'CO',deepening:'AP',source:'SO'};
const context=(node:Node)=>hierarchy({...node,sources:[]});

export function typedGraphSearch(input:Record<string,unknown>):Query{
  return Object.fromEntries([...scopeKeys,'type'].flatMap(key=>typeof input[key]==='string'?[[key,input[key]]]:[]));
}
export function TypedGraphLink({scope,label='Graphe des relations typées'}:{scope:Query;label?:string}){
  return <Link className="text-button" to={typedGraphRoute} search={scope}>{label}</Link>;
}
const stepX=210,stepY=125,nodeWidth=160,nodeHeight=50;
type Point={x:number;y:number};
function near(a:Point,b:Point,pad=0):Point{
  const x=b.x-a.x,y=b.y-a.y;
  const ratio=Math.min((nodeWidth/2+pad)/Math.max(Math.abs(x),.01),(nodeHeight/2+pad)/Math.max(Math.abs(y),.01));
  return {x:a.x+x*ratio,y:a.y+y*ratio};
}
function orderedNodes(graph:Graph,center?:string){
  const indexed=new Map(graph.nodes.map(row=>[row.notionId,row]));
  const neighbors=new Map<string,Set<string>>();
  for(const {from,to} of graph.edges){
    if(!neighbors.has(from))neighbors.set(from,new Set());
    if(!neighbors.has(to))neighbors.set(to,new Set());
    neighbors.get(from)!.add(to);neighbors.get(to)!.add(from);
  }
  const seen=new Set<string>(),ordered:Node[]=[];
  for(const root of [center,...indexed.keys()]){
    if(!root||seen.has(root)||!indexed.has(root))continue;
    const queue=[root];seen.add(root);
    for(let i=0;i<queue.length;i++){
      const id=queue[i]!,node=indexed.get(id);
      if(node)ordered.push(node);
      for(const value of neighbors.get(id)??[]){
        if(!seen.has(value)&&indexed.has(value)){seen.add(value);queue.push(value);}
      }
    }
  }
  return ordered;
}
const maxVisualNodes=64,maxVisualEdges=96;
function VisualGraph({nodes,edges,active,onSelect}:{nodes:Node[];edges:Edge[];active:string;onSelect:(id:string)=>void}){
  const marker=useId(),caption=useId();
  const shown=nodes.slice(0,maxVisualNodes);
  const columns=Math.max(1,Math.min(5,Math.ceil(Math.sqrt(shown.length))));
  const rows=Math.ceil(shown.length/columns);
  const positions=new Map(shown.map((node,index)=>[node.notionId,{
    x:stepX/2+(index%columns)*stepX,y:stepY/2+Math.floor(index/columns)*stepY,
  }]));
  const labels=new Map(shown.map(node=>[node.notionId,node.name]));
  const visibleEdges=edges.filter(edge=>positions.has(edge.from)&&positions.has(edge.to)).slice(0,maxVisualEdges);
  const grouped=new Map<string,Edge[]>();
  for(const edge of visibleEdges){
    const key=[edge.from,edge.to].sort().join('/');
    grouped.set(key,[...grouped.get(key)??[],edge]);
  }
  return <figure aria-labelledby={caption} className="typed-graph-figure">
    <figcaption id={caption}>Les flèches indiquent le sens enregistré ; la contradiction ne porte pas de flèche. La liste fournit les mêmes liens au clavier.
      {(nodes.length!==shown.length||edges.length!==visibleEdges.length)&&' Le dessin est limité ; tout le résultat chargé reste accessible dans les listes.'}
    </figcaption>
    <div className="typed-graph-canvas">
      <svg width={columns*stepX} height={rows*stepY} viewBox={'0 0 '+columns*stepX+' '+rows*stepY} aria-hidden="true">
        <defs><marker id={marker} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke"/></marker></defs>
        {[...grouped.values()].flatMap(group=>group.map((edge,index)=>{
          const a=positions.get(edge.from)!,b=positions.get(edge.to)!;
          const norm=Math.hypot(b.x-a.x,b.y-a.y)||1;
          const side=(index-(group.length-1)/2)*28*(edge.from<edge.to?1:-1);
          const control={x:(a.x+b.x)/2-(b.y-a.y)*side/norm,y:(a.y+b.y)/2+(b.x-a.x)*side/norm};
          const start=near(a,control),end=near(b,control,edge.directed?4:0);
          const x=.25*start.x+.5*control.x+.25*end.x,y=.25*start.y+.5*control.y+.25*end.y;
          const activeEdge=edge.from===active||edge.to===active;
          return <g key={edge.id} className={activeEdge?'typed-edge is-active':'typed-edge'} data-directed={edge.directed}>
            <title>{relationLabels[edge.type]} : {labels.get(edge.from)} {edge.directed?'→':'↔'} {labels.get(edge.to)}</title>
            <path d={'M '+start.x+' '+start.y+' Q '+control.x+' '+control.y+' '+end.x+' '+end.y} markerEnd={edge.directed?'url(#'+marker+')':undefined}/>
            <rect x={x-13} y={y-10} width="26" height="20" rx="4"/>
            <text x={x} y={y} textAnchor="middle" dominantBaseline="central">{shortType[edge.type]}</text>
          </g>;
        }))}
        {shown.map(node=>{
          const {x,y}=positions.get(node.notionId)!;
          const graphemes=Array.from(node.name);
          return <g key={node.notionId} transform={'translate('+x+' '+y+')'} onClick={()=>onSelect(node.notionId)}
            className={node.notionId===active?'typed-node is-active':'typed-node'}>
            <title>{node.name} · {context(node)}</title>
            <rect x={-nodeWidth/2} y={-nodeHeight/2} rx="8" width={nodeWidth} height={nodeHeight}/>
            <text textAnchor="middle" dominantBaseline="central">{graphemes.length>20?graphemes.slice(0,19).join('')+'…':node.name}</text>
          </g>;
        })}
      </svg>
    </div>
    {!!visibleEdges.length&&<ul className="typed-graph-legend" aria-label="Légende des relations">{types.filter(type=>visibleEdges.some(edge=>edge.type===type)).map(type=>
      <li key={type}><strong>{shortType[type]}</strong> {relationLabels[type]}</li>)}</ul>}
  </figure>;
}

export function TypedGraph({scope}:{scope:Query}){
  const search=new URLSearchParams(Object.entries(scope)).toString();
  const navigate=useNavigate();
  const [result,setResult]=useState<Result|null>(null),[retry,setRetry]=useState(0),[chosen,setChosen]=useState('');
  const [creating,setCreating]=useState(false),[notice,setNotice]=useState('');
  const createOpener=useRef<HTMLButtonElement>(null),chosenHeading=useRef<HTMLHeadingElement>(null),focusCreated=useRef('');
  function created(target:NotionScope,notion:Notion){
    setCreating(false);setChosen(notion.id);focusCreated.current=notion.id;
    setNotice('Notion « '+notion.name+' » créée. Aucun lien n’a été ajouté.');
    void navigate({to:typedGraphRoute,search:{...target,notionId:notion.id,type:scope.type}});
  }
  function cancelCreation(){
    setCreating(false);
    requestAnimationFrame(()=>createOpener.current?.focus());
  }

  useEffect(()=>{
    const abort=new AbortController();
    void domainRequest<Graph>('/api/typed-notion-map'+(search?'?'+search:''),abort.signal)
      .then(value=>{if(!abort.signal.aborted)setResult({query:search,value});})
      .catch(error=>{if(!abort.signal.aborted)setResult({query:search,error:error instanceof Error?error.message:'Impossible de charger le graphe.'});});
    return ()=>abort.abort();
  },[search,retry]);
  const current=result?.query===search?result:null;
  const data=current&&'value'in current?current.value:undefined;
  const nodes=useMemo(()=>data?orderedNodes(data,scope.notionId):[],[data,scope.notionId]);
  const index=new Map(nodes.map(node=>[node.notionId,node]));
  const selected=index.get(chosen)||index.get(scope.notionId??'')||nodes[0];
  const center=scope.notionId?index.get(scope.notionId):undefined;
  const edges=data?.edges??[];
  useEffect(()=>{
    if(focusCreated.current&&selected?.notionId===focusCreated.current){
      chosenHeading.current?.focus();
      focusCreated.current='';
    }
  },[selected?.notionId]);

  const changeType=(type:string)=>{
    setChosen('');
    void navigate({to:typedGraphRoute,search:{...scope,type:type||undefined}});
  };
  return <section className="panel typed-graph" aria-labelledby="typed-graph-title">
    <div className="reader-actions"><Link to="/domains">Retour aux domaines</Link>
      <Link to="/notion-map" search={Object.fromEntries(scopeKeys.flatMap(key=>typeof scope[key]==='string'?[[key,scope[key]]]:[]))}>Cartographie des liens simples</Link>
      {scope.domainId&&<TypedGraphLink scope={{type:scope.type}} label="Voir toute la bibliothèque"/>}
    </div>
    <h1 id="typed-graph-title">Graphe des relations typées</h1>
    <p>Les relations ci-dessous ont été enregistrées explicitement. Ce graphe ne mesure pas la maîtrise et ne déduit pas de lacunes.</p>
    <p>{center?'Centré sur « '+center.name+' » et ses liens directs (y compris les liens hors cours).'
      :scope.courseId?'Périmètre du cours sélectionné.':scope.domainId?'Périmètre du domaine sélectionné.':'Périmètre : toute la bibliothèque.'}</p>
    <label htmlFor="typed-graph-filter">Type de relation</label>
    <select id="typed-graph-filter" value={scope.type??''} onChange={event=>changeType(event.currentTarget.value)}>
      {!!scope.type&&!types.includes(scope.type as RelationType)&&<option value={scope.type}>Type non reconnu</option>}
      <option value="">Tous les types</option>
      {types.map(type=><option key={type} value={type}>{relationLabels[type]}</option>)}
    </select>
    {notice&&<p role="status">{notice}</p>}
    {data&&(creating?<CreateGraphNode key={search} scope={scope} onCancel={cancelCreation} onCreated={created}/>
      :<button ref={createOpener} className="secondary graph-create-opener" type="button"
        onClick={()=>{setNotice('');setCreating(true);}}>Créer un nœud de connaissance</button>)}
    {!current&&<p role="status">Chargement du graphe…</p>}
    {current&&'error'in current&&<div role="alert" className="notice notice-error"><p>{current.error}</p>
      <button className="secondary" type="button" onClick={()=>{setResult(null);setRetry(n=>n+1);}}>Réessayer</button></div>}
    {data?.truncated&&<p className="notice" role="status">Résultat limité. Réduis le périmètre ou filtre par type pour voir une partie plus précise du graphe.</p>}
    {data&&edges.length===0&&<p className="notice">{scope.type?'Aucune relation de ce type dans ce périmètre. Essaie un autre filtre.'
      :nodes.length?'Aucune relation typée enregistrée ici. Ouvre une notion pour en ajouter.':'Aucune notion n’est disponible dans ce périmètre.'}</p>}
    {data&&nodes.length>0&&<>
      <VisualGraph nodes={nodes} edges={edges} active={selected?.notionId??''} onSelect={setChosen}/>
      {selected&&<aside className="typed-graph-detail" aria-live="polite">
        <h2 ref={chosenHeading} tabIndex={-1}>{selected.name}</h2><p>{context(selected)}</p>
        <div className="reader-actions">
          <Link className="primary" to={notionRoute} params={identity(selected)}>Ouvrir cette notion</Link>
          <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId:selected.domainId,courseId:selected.courseId}}
            search={{section:selected.sectionId,notion:selected.notionId}}>Lire cette notion</Link>
          {scope.notionId!==selected.notionId&&<TypedGraphLink scope={{...identity(selected),type:scope.type}} label="Centrer sur cette notion"/>}
        </div>
        <GraphNodeSources key={[selected.domainId,selected.courseId,selected.sectionId,selected.notionId].join('/')} node={selected}/>
      </aside>}
      <ul className="typed-graph-notions" aria-label="Notions représentées">{nodes.map(node=><li key={node.notionId}>
        <button type="button" className="secondary" aria-pressed={selected?.notionId===node.notionId} onClick={()=>setChosen(node.notionId)}>
          <strong>{node.name}</strong><small>{context(node)}</small>
        </button>
      </li>)}</ul>
      {edges.length>0&&<section aria-labelledby="typed-graph-edges"><h2 id="typed-graph-edges">Relations et justifications</h2>
        <ul className="typed-graph-relations">{edges.map(edge=>{
          const from=index.get(edge.from),to=index.get(edge.to);
          if(!from||!to)return null;
          return <li key={edge.id}>
            <p><strong>{relationLabels[edge.type]}</strong> · {relationSentence(edge.type,edge.directed?'outgoing':'symmetric',from.name,to.name)}</p>
            <p>{edge.directed?'Relation orientée':'Relation symétrique sans direction'}</p>
            {edge.rationale&&<p className="typed-graph-rationale"><strong>Justification : </strong>{edge.rationale}</p>}
            <div className="reader-actions">
              <Link to={notionRoute} params={identity(from)}>Ouvrir « {from.name} »</Link>
              <Link to={notionRoute} params={identity(to)}>Ouvrir « {to.name} »</Link>
            </div>
            <GraphRelationEvidence relationId={edge.id}/>
          </li>;
        })}</ul>
      </section>}
    </>}
  </section>;
}
