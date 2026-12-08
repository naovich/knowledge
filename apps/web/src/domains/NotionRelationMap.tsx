import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {hierarchy,identity,relationGroup,relations,type NotionIdentity,type NotionLink} from './notion-links-model';
import {RelationCitation} from './RelationCitation';
import {NotionAssessmentHistory} from './NotionAssessmentHistory';
import {CreateMapNode} from './CreateMapNode';
import './notion-relation-map.css';

const route='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
const shown=8;
const center={x:250,y:145};
const edgeKind=(link:NotionLink)=>{
  switch(link.relation){
    case 'prerequisite':case 'prerequisite_for':return 'prerequisite';
    case 'depends_on':case 'dependency_of':return 'dependency';
    case 'contradicts':return 'contradiction';
    case 'deepens':case 'deepened_by':return 'detail';
    case 'based_on':case 'basis_of':return 'source';
    default:return 'related';
  }
};
const shorten=(s:string)=>Array.from(s).length>18?Array.from(s).slice(0,17).join('')+'…':s;

export function NotionRelationMap({from,name,links,allLinkCount,onNodeLinked}:{
  from:NotionIdentity;name:string;links:NotionLink[];allLinkCount:number;onNodeLinked:(link:NotionLink)=>void;
}){
  const [open,setOpen]=useState(false),[assessments,setAssessments]=useState(false),[selected,setSelected]=useState<string|null>(null),[page,setPage]=useState(0);
  const [creating,setCreating]=useState(false);
  const title=useId(),newButton=useRef<HTMLButtonElement>(null);
  function closeCreator(){
    setCreating(false);
    requestAnimationFrame(()=>newButton.current?.focus());
  }
  function showCreated(link:NotionLink){
    onNodeLinked(link);
    setPage(Math.floor((allLinkCount-(links.some(item=>item.id===link.id)?1:0))/shown));
    setSelected(link.id);
    closeCreator();
  }
  useEffect(()=>{
    if(selected&&!links.some(link=>link.id===selected))setSelected(null);
  },[selected,links]);
  const maxPage=Math.max(0,Math.ceil(links.length/shown)-1),current=Math.min(page,maxPage);
  const nodes=links.slice(current*shown,(current+1)*shown).map((link,index,group)=>{
    const angle=(Math.PI*2*index/group.length)-Math.PI/2;
    return {link,x:center.x+174*Math.cos(angle),y:center.y+103*Math.sin(angle)};
  });
  const active=nodes.find(node=>node.link.id===selected)?.link??null;
  return <section className="notion-map" aria-labelledby={title}>
    <h4 id={title}>Cartographie relationnelle</h4>
    <button type="button" className="secondary" aria-expanded={open} aria-controls={title+'map'} onClick={()=>{setOpen(!open);if(open)setCreating(false);}}>
      {open?'Masquer la cartographie':'Ouvrir la cartographie'}
    </button>
    {open&&<div id={title+'map'}>
      <p>Carte centrée sur « {name} ». Seuls ses liens directs sont affichés.</p>
      {!creating?<button type="button" ref={newButton} onClick={()=>setCreating(true)}>Créer un nœud de connaissance</button>:
        <CreateMapNode from={from} name={name} onLinked={showCreated} onClose={closeCreator}/>}
      {!nodes.length?<p role="status">Aucun lien à représenter pour cette notion.</p>:<>
        <svg className="notion-map-graph" viewBox="0 0 500 290" aria-hidden="true">
          {nodes.map(({link,x,y})=><line key={link.id} x1={center.x} y1={center.y} x2={x} y2={y}
            data-relation={edgeKind(link)} className={!active||link.id===active.id?'is-active':undefined}>
            <title>{relationGroup[link.relation]} : {relations[link.relation]}</title>
          </line>)}
          <g className="notion-map-node notion-map-center" onClick={()=>setSelected(null)}>
            <circle cx={center.x} cy={center.y} r={13}/>
            <text x={center.x} y={center.y+25}>{shorten(name)}</text>
          </g>
          {nodes.map(({link,x,y})=><g key={link.id} className={'notion-map-node'+(link.id===selected?' is-active':'')}
            onClick={()=>setSelected(link.id)}>
            <title>{link.target.name} · {relationGroup[link.relation]} · {hierarchy(link.target)}</title>
            <circle cx={x} cy={y} r={12}/><text x={x} y={y+23}>{shorten(link.target.name)}</text>
          </g>)}
        </svg>
        <div className="notion-map-legend" role="group" aria-label="Sélectionner un nœud">
          <button type="button" aria-pressed={!active} onClick={()=>setSelected(null)}>Centre : {name}</button>
          {nodes.map(({link})=><button type="button" key={link.id} aria-pressed={link.id===active?.id} onClick={()=>setSelected(link.id)}>
            <strong>{link.target.name}</strong><small>{relationGroup[link.relation]} · {hierarchy(link.target)}</small>
          </button>)}
        </div>
        <div role="status" className="notion-map-selection">
          {active?<p><strong>{active.target.name}</strong> · {hierarchy(active.target)} · {relationGroup[active.relation]} : {relations[active.relation]}.</p>:<p>
            « {name} » · {links.length} relation{links.length===1?'':'s'} directe{links.length===1?'':'s'}.
          </p>}
        </div>
        {active?.note.trim()&&<p className="notion-map-selection"><strong>Pourquoi ce lien :</strong> {active.note}</p>}
        {active&&<RelationCitation citation={active.citation}/>}
        {active&&<Link to={route} params={identity(active.target)}>Ouvrir la notion sélectionnée</Link>}
        {!active&&<Link to={route} params={from}>Ouvrir la notion centrale</Link>}
        {maxPage>0&&<div className="domains-actions" role="group" aria-label="Pages de liens directs">
          <button type="button" aria-disabled={current===0} onClick={()=>{if(current>0){setSelected(null);setPage(current-1);}}}>Précédents</button>
          <span>{current+1}/{maxPage+1}</span>
          <button type="button" aria-disabled={current===maxPage} onClick={()=>{if(current<maxPage){setSelected(null);setPage(current+1);}}}>Suivants</button>
        </div>}
      </>}
      <p><button type="button" aria-expanded={assessments} aria-controls={title+'assessments'} onClick={()=>setAssessments(open=>!open)}>
        {assessments?'Masquer les exercices associés':'Afficher les exercices associés'}
      </button></p>
      {assessments&&<div id={title+'assessments'}><NotionAssessmentHistory key={JSON.stringify(active?identity(active.target):from)}
        identity={active?identity(active.target):from} name={active?.target.name??name}/></div>}
    </div>}
  </section>;
}
