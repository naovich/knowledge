import {useId,type ReactNode} from 'react';
import {safeSourceUrl, sourceLabels, type Notion, type NotionBlock} from '../domains/notion-model';
import {BookOriginDetails} from './BookOriginDetails';
import './study-card.css';

function hasText(block:NotionBlock){
  return block.kind==='list'?block.items.some(item=>item.trim()):Boolean(block.text.trim());
}
function StudyPoint({block}:{block:NotionBlock}){
  switch(block.kind){
    case 'heading':return <h4>{block.text}</h4>;
    case 'subheading':return <h5>{block.text}</h5>;
    case 'list':return <ul>{block.items.filter(item=>item.trim()).map((item,index)=><li key={index}>{item}</li>)}</ul>;
    case 'quote':return <blockquote>{block.text}</blockquote>;
    case 'paragraph':
    case 'example':
    case 'caution':return <p>{block.text}</p>;
  }
}
function StudyGroup({name,children,empty}:{name:string;children?:ReactNode;empty:string}){
  const id=useId();
  return <section className="notion-study-group" aria-labelledby={id}>
    <h3 id={id}>{name}</h3>
    {children??<p className="notion-study-empty">{empty}</p>}
  </section>;
}
export function NotionStudyCard({notion}:{notion:Notion}){
  const blocks=notion.blocks.filter(hasText);
  const points=blocks.filter(block=>block.kind!=='example'&&block.kind!=='caution');
  const examples=blocks.filter(block=>block.kind==='example');
  const cautions=blocks.filter(block=>block.kind==='caution');
  const usable=Boolean(notion.definition.trim()||notion.explanation.trim()||notion.example.trim()||notion.caution.trim()||blocks.length||notion.sources.length||notion.bookOrigin);
  return <div className="notion-study-card">
    <p>Cette fiche reprend uniquement les contenus déjà enregistrés dans la notion. Aucun résumé n’est généré.</p>
    {!usable&&<p className="notice" role="status">Cette notion ne contient encore aucun élément pour sa fiche.</p>}
    <StudyGroup name="Définition" empty="Aucune définition renseignée.">
      {notion.definition.trim()?<p>{notion.definition}</p>:undefined}
    </StudyGroup>
    <StudyGroup name="Points clés" empty="Aucune explication ni aucun bloc de lecture renseigné.">
      {notion.explanation.trim()||points.length?<>{notion.explanation.trim()&&<p>{notion.explanation}</p>}
        {points.map((block,index)=><StudyPoint key={index} block={block}/>)}</>:undefined}
    </StudyGroup>
    <StudyGroup name="Exemples" empty="Aucun exemple renseigné.">
      {notion.example.trim()||examples.length?<>{notion.example.trim()&&<p>{notion.example}</p>}
        {examples.map((block,index)=><StudyPoint key={index} block={block}/>)}</>:undefined}
    </StudyGroup>
    <StudyGroup name="Pièges et points d’attention" empty="Aucun piège ni point d’attention renseigné.">
      {notion.caution.trim()||cautions.length?<>{notion.caution.trim()&&<p>{notion.caution}</p>}
        {cautions.map((block,index)=><StudyPoint key={index} block={block}/>)}</>:undefined}
    </StudyGroup>
    {notion.bookOrigin&&<BookOriginDetails origin={notion.bookOrigin}/>}
    <StudyGroup name="Sources de la notion" empty="Aucune source associée.">
      {notion.sources.length?<ul>{notion.sources.map((source,index)=>{
        const href=source.url?safeSourceUrl(source.url):null;
        return <li key={index}>{sourceLabels[source.kind]} : {href?<a href={href} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}{source.locator?' · '+source.locator:''}</li>;
      })}</ul>:undefined}
    </StudyGroup>
  </div>;
}
