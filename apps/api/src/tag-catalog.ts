import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';
import type { TagTarget } from './tags.ts';

type Label = {id:string;name:string};
export type ContentIdentity = {kind:TagTarget['kind'];id:string};
export type TaggedContent = ContentIdentity & {
  name:string;
  context:{domain:Label;course?:Label;module?:Label;chapter?:Label;section?:Label};
};

type Hierarchy = {
  domains:Pick<DomainStore,'list'>;
  courses:Pick<CourseStore,'list'>;
  courseStructure:Pick<CourseStructureStore,'list'>;
  notions:Pick<NotionStore,'list'>;
};
const label=({id,name}:Label):Label=>({id,name});
export const contentKey=(v:ContentIdentity)=>v.kind+':'+v.id;

async function live<T>(lookup:()=>Promise<T[]>):Promise<T[]>{
  try{return await lookup();}
  catch(error){if(error instanceof ApiError&&error.status===404)return [];throw error;}
}

/** Resolve persisted (kind,id) against the current hierarchy, not the item's location at assignment. */
export function tagCatalog({domains,courses,courseStructure,notions}:Hierarchy){
  return async (identities:ContentIdentity[]):Promise<TaggedContent[]>=>{
    const remaining=new Map<ContentIdentity['kind'],Set<string>>();
    for(const identity of identities){
      const ids=remaining.get(identity.kind)??new Set<string>();
      ids.add(identity.id);
      remaining.set(identity.kind,ids);
    }
    if(!remaining.size)return [];
    const output:TaggedContent[]=[];
    const append=(kind:ContentIdentity['kind'],data:Label,context:TaggedContent['context'])=>{
      const ids=remaining.get(kind);
      if(!ids?.delete(data.id))return;
      output.push({...label(data),kind,context});
      if(!ids.size)remaining.delete(kind);
    };
    for(const domain of await domains.list()){
      const domainContext={domain:label(domain)};
      append('domain',domain,domainContext);
      if(!remaining.size)break;
      if(remaining.size===1&&remaining.has('domain'))continue;
      for(const course of await live(()=>courses.list(domain.id))){
        const courseContext={...domainContext,course:label(course)};
        // The course itself is the result; its context contains only the domain.
        append('course',course,domainContext);
        if(!remaining.size)break;
        if(!(['module','chapter','section','notion'] as const).some(kind=>remaining.has(kind)))continue;
        const nodes=await live(()=>courseStructure.list(domain.id,course.id));
        const byId=new Map<string,StructureNode>(nodes.map(n=>[n.id,n]));
        for(const node of nodes){
          const context:TaggedContent['context']={...courseContext};
          let parent=byId.get(node.parentId);
          // Structure is validated upstream; this bound also avoids following any unexpected cycle.
          for(let depth=0;parent&&depth<3;depth++){
            context[parent.kind]=label(parent);
            parent=byId.get(parent.parentId);
          }
          append(node.kind,node,context);
          if(!remaining.size)break;
          if(node.kind==='section'&&remaining.has('notion')){
            const notionContext={...context,section:label(node)};
            for(const notion of await live(()=>notions.list(domain.id,course.id,node.id)))
              append('notion',notion,notionContext);
            if(!remaining.size)break;
          }
        }
      }
    }
    return output;
  };
}
