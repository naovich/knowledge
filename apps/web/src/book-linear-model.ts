import type {PreparedDocument} from './api.ts';

export const linearChunkSize=1200;
const chunkPattern=new RegExp('[\\s\\S]{1,'+linearChunkSize+'}','gu');
export type LinearPart={text:string;page?:number;blockId?:string};

/** Use the entire extracted text when S1 provides it; never reorder source blocks in fallback mode. */
export function linearParts(prepared:PreparedDocument):LinearPart[]{
  if(prepared.fullText?.trim()){
    const chunks=prepared.fullText.match(chunkPattern)??[];
    return chunks.map(text=>({text}));
  }
  return (prepared.blocks??[]).flatMap(block=>{
    if(!block.text?.trim())return [];
    const page=block.sourceRef?.page;
    const ref=typeof page==='number'&&Number.isSafeInteger(page)&&page>0?{page}:{};
    return (block.text.match(chunkPattern)??[]).map(text=>({text,blockId:block.blockId,...ref}));
  });
}
