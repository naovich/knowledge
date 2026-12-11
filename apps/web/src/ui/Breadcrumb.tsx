import {Link} from '@tanstack/react-router';
import {ChevronRight} from 'lucide-react';
import {listDomains} from '../domains/domain-model';
import {listCourses} from '../domains/course-model';
import {listStructure,type StructureNode} from '../domains/structure-model';
import {useLoad} from './data';

export type Crumb={label:string;domainId?:string;courseId?:string;sectionId?:string};
/** E16-US02: Bibliothèque › domaine › cours › chapitre, each level one click up. The last item is the current page. */
export function Breadcrumb({items}:{items:Crumb[]}){
  return <nav aria-label="Fil d’Ariane" className="breadcrumb"><ol>
    {items.map((item,i)=>{
      const last=i===items.length-1;
      const link=last?<span aria-current="page">{item.label}</span>
        :!item.domainId&&i>0?<span>{item.label}</span>
        :item.courseId&&item.domainId?<Link to="/domains/$domainId/courses/$courseId" params={{domainId:item.domainId,courseId:item.courseId}} search={{sectionId:item.sectionId}}>{item.label}</Link>
        :item.domainId?<Link to="/domains" search={{domainId:item.domainId,courseId:undefined}}>{item.label}</Link>
        :<Link to="/domains" search={{domainId:undefined,courseId:undefined}}>{item.label}</Link>;
      return <li key={i}>{link}{!last&&<ChevronRight aria-hidden="true"/>}</li>;
    })}
  </ol></nav>;
}
/** Names of the domain, course and chapter around a section, for the breadcrumb. */
export function useCoursePath(domainId:string,courseId:string,sectionId?:string){
  const [path]=useLoad(async signal=>{
    const [domains,courses,nodes]=await Promise.all([listDomains(signal),listCourses(domainId,signal),listStructure(domainId,courseId,signal)]);
    const byId=new Map<string,StructureNode>(nodes.map(node=>[node.id,node]));
    const section=sectionId?byId.get(sectionId):undefined,chapter=section?byId.get(section.parentId):undefined;
    return {domain:domains.find(d=>d.id===domainId)?.name??'Domaine',course:courses.find(c=>c.id===courseId)?.name??'Cours',
      chapter:chapter?.kind==='chapter'?chapter:undefined,section};
  },[domainId,courseId,sectionId]);
  return path.state==='ready'?path.value:null;
}
