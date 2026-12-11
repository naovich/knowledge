import {safeSourceUrl,sourceLabels,type Notion} from './notion-model';

/** The readable content of a notion: its fields, its blocks and its sources. */
export function TextBlocks({notion}:{notion:Notion}){
  return <>
    {([['Définition',notion.definition],['Explication',notion.explanation],['Exemple',notion.example],['Point d’attention',notion.caution]] as const)
      .map(([label,value])=>value.trim()&&<div key={label}><h4>{label}</h4><p className="reader-prose">{value}</p></div>)}
    {notion.blocks.map((block,i)=>{
      if(block.kind==='list')return <ul key={i}>{block.items.map((item,j)=><li key={j}>{item}</li>)}</ul>;
      if(block.kind==='heading'||block.kind==='subheading')return <h4 key={i}>{block.text}</h4>;
      if(block.kind==='quote')return <blockquote key={i}>{block.text}</blockquote>;
      return <p key={i} className="reader-prose">{block.kind==='caution'&&<strong>Attention : </strong>}{block.text}</p>;
    })}
    {!!notion.sources.length&&<div><h4>Sources de la notion</h4><ul>{notion.sources.map((source,i)=>{
      const url=source.url?safeSourceUrl(source.url):undefined;
      return <li key={i}>{sourceLabels[source.kind]} : {url?<a href={url} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}
        {source.locator?' · '+source.locator:''}</li>;
    })}</ul></div>}
  </>;
}
