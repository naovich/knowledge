import {sourceOriginal,type DocumentBlock,type Source} from '../api';
import {formatMediaTime,isMediaKind,validMediaTime} from '../media-model';

type Citation={blockId:string;page?:number};
export const isPdfSourceKind=(kind:Source['kind'])=>kind===undefined||kind==='pdf';
export const blockTarget=(id:string)=>'source-block-'+encodeURIComponent(id);
const validPage=(page:unknown):page is number=>typeof page==='number'&&Number.isSafeInteger(page)&&page>0;

export function uniquePreparedBlocks(blocks:DocumentBlock[]|undefined){
  const indexed=new Map<string,DocumentBlock|null>();
  for(const block of blocks??[]){
    if(block.blockId)indexed.set(block.blockId,indexed.has(block.blockId)?null:block);
  }
  return indexed;
}

export function SourceSummaryCitations({sourceId,sourceKind,blocks,citations}:{
  sourceId:string;sourceKind:Source['kind'];blocks:DocumentBlock[]|undefined;citations:Citation[];
}){
  const prepared=uniquePreparedBlocks(blocks),pdf=isPdfSourceKind(sourceKind);
  const byBlock=new Map<string,Citation[]>();
  for(const cite of citations){
    const same=byBlock.get(cite.blockId);
    if(same)same.push(cite);else byBlock.set(cite.blockId,[cite]);
  }
  return <ul>{[...byBlock].map(([id,group])=>{
    const block=prepared.get(id);
    if(!block)return <li key={id}>Bloc {id} indisponible dans la préparation actuelle.</li>;
    const {page,timestampStartSec:start,timestampEndSec:end}=block.sourceRef??{};
    if(pdf&&validPage(page)&&group.some(cite=>cite.page===page))return <li key={id}>
      <a href={sourceOriginal(sourceId,page)} target="_blank" rel="noopener noreferrer">Page {page}, bloc {id}</a>
    </li>;
    const anchor=blockTarget(id);
    return <li key={id}><a href={'#'+anchor} onClick={event=>{
      if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
      event.preventDefault();
      document.getElementById(anchor)?.focus();
    }}>Bloc {id}</a>
      {isMediaKind(sourceKind)&&validMediaTime(start)&&validMediaTime(end)&&end>start&&
        <span className="media-time-reference"> · Repère média : {formatMediaTime(start)} à {formatMediaTime(end)}</span>}
    </li>;
  })}</ul>;
}
