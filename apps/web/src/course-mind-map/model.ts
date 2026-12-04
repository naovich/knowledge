import {orderedTree,type ReaderSearch} from '../course-reader/model';
import type {Notion,NotionBlock} from '../domains/notion-model';
import {structureLabels,type StructureNode} from '../domains/structure-model';

export type MapBranch={id:string;label:string;kind:string;children:MapBranch[];search?:ReaderSearch;hash?:string};

export const blockAnchor=(index:number)=>'notion-reading-block-'+index;

export function notionBranches(blocks:NotionBlock[],sectionId:string,notionId:string){
  const branches:MapBranch[]=[];
  let heading:MapBranch|undefined;
  for(const [index,block] of blocks.entries()){
    if((block.kind!=='heading'&&block.kind!=='subheading')||!block.text.trim())continue;
    const hash=blockAnchor(index);
    const branch={id:hash,label:block.text,kind:block.kind==='heading'?'Titre':'Sous-titre',children:[],
      hash,search:{section:sectionId,notion:notionId}};
    if(block.kind==='heading'){branches.push(branch);heading=branch;}
    else if(heading)heading.children.push(branch);
    else branches.push(branch); // no preceding heading, therefore no parent invented
  }
  return branches;
}

function treeBranches(tree:ReturnType<typeof orderedTree>):MapBranch[]{
  return tree.map(({node,children})=>({
    id:node.id,label:node.name,kind:structureLabels[node.kind],children:treeBranches(children),
    search:node.kind==='section'?{section:node.id,map:true}:{node:node.id,map:true},
  }));
}

export function courseBranches(nodes:StructureNode[],courseId:string,itemId:string|undefined,notions:Notion[]){
  const tree=orderedTree(nodes,courseId);
  if(!itemId)return treeBranches(tree);
  const find=(entries:ReturnType<typeof orderedTree>):ReturnType<typeof orderedTree>[number]|undefined=>{
    for(const entry of entries){
      if(entry.node.id===itemId)return entry;
      const child=find(entry.children);
      if(child)return child;
    }
  };
  const entry=find(tree);
  if(!entry)return [];
  if(entry.node.kind==='section')return notions.map(notion=>({
    id:notion.id,label:notion.name,kind:'Notion',children:[],search:{section:entry.node.id,notion:notion.id,map:true},
  }));
  return treeBranches(entry.children);
}
