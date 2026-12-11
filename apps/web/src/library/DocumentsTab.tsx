import {Link} from '@tanstack/react-router';
import {FilePlus2,FileText,Globe,Headphones,Image as ImageIcon,Sparkles,Type,X,type LucideIcon} from 'lucide-react';
import {useEffect,useId,useState} from 'react';
import {errorMessage,listSources,sourceDisplayName,type Source} from '../api';
import {listTargetAttachments} from '../source-attachments-api';
import {EmptyState,ErrorState,LoadingState} from '../ui/States';
import {plural,useLoad,type CourseSummary} from '../ui/data';
import {documentKind,documentKindLabels,filterDocuments,presentKinds,type DocumentKind} from './documents-model';

const kindIcons:Record<DocumentKind,LucideIcon>={pdf:FileText,docx:FileText,image:ImageIcon,text:Type,web:Globe,media:Headphones};
const statusLabels:Record<Source['status'],string>={ready:'Prêt',partial:'Lu en partie',empty:'Vide',error:'Illisible'};
const date=(value:string)=>{const parsed=new Date(value);return Number.isNaN(parsed.getTime())?'':parsed.toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'});};

/** E16-US10: the library's « Documents » tab. Sources as cards, filterable by type and by course; one click opens the reading. */
export function DocumentsTab({courses}:{courses:CourseSummary[]}){
  const id=useId();
  const [list,reload]=useLoad(signal=>listSources('',signal));
  const [kind,setKind]=useState<DocumentKind|''>(''),[courseId,setCourseId]=useState('');
  const [attached,setAttached]=useState<{courseId:string;ids:Set<string>}|null>(null),[attachError,setAttachError]=useState('');
  useEffect(()=>{
    if(!courseId){setAttached(null);setAttachError('');return;}
    const course=courses.find(item=>item.courseId===courseId);
    if(!course){setCourseId('');return;}
    const abort=new AbortController();setAttachError('');
    listTargetAttachments({kind:'course',id:course.courseId,domainId:course.domainId},abort.signal)
      .then(result=>{if(!abort.signal.aborted)setAttached({courseId,ids:new Set(result.items.map(item=>item.sourceId))});})
      .catch(error=>{if(!abort.signal.aborted)setAttachError(errorMessage(error));});
    return ()=>abort.abort();
  },[courseId,courses]);
  if(list.state==='loading')return <LoadingState>Chargement de tes documents…</LoadingState>;
  if(list.state==='error')return <ErrorState retry={reload}>{list.message}</ErrorState>;
  const sources=list.value.sources;
  const importLink=<Link to="/sources" search={{}} className="secondary"><FilePlus2 aria-hidden="true"/>Importer un document</Link>;
  if(!sources.length)return <EmptyState illustration="telescope" title="Aucun document pour l’instant"
    action={<div className="row center"><Link to="/creer" className="primary">Créer un cours depuis un document</Link>{importLink}</div>}>
    Un PDF, une page web, un texte ou un enregistrement : tout ce que tu importes se retrouve ici, prêt à lire.</EmptyState>;
  const courseReady=!courseId||attached?.courseId===courseId;
  const visible=filterDocuments(sources,{kind,courseSources:courseId&&courseReady?attached?.ids??null:null});
  const kinds=presentKinds(sources);
  return <div className="documents-tab">
    <div className="library-filters" role="search" aria-label="Filtrer les documents">
      <label className="library-tag" htmlFor={id+'kind'}><span className="sr-only">Type de document</span>
        <select id={id+'kind'} value={kind} onChange={event=>setKind(event.currentTarget.value as DocumentKind|'')}>
          <option value="">Tous les types</option>
          {kinds.map(item=><option key={item} value={item}>{documentKindLabels[item]}</option>)}
        </select></label>
      {courses.length>0&&<label className="library-tag" htmlFor={id+'course'}><span className="sr-only">Cours</span>
        <select id={id+'course'} value={courseId} onChange={event=>setCourseId(event.currentTarget.value)}>
          <option value="">Tous les cours</option>
          {courses.map(course=><option key={course.courseId} value={course.courseId}>{course.name}</option>)}
        </select></label>}
      {(kind||courseId)&&<button type="button" className="ghost" onClick={()=>{setKind('');setCourseId('');}}><X aria-hidden="true"/>Effacer</button>}
      {importLink}
    </div>
    {attachError&&<ErrorState retry={()=>{const value=courseId;setCourseId('');setTimeout(()=>setCourseId(value));}}>{attachError}</ErrorState>}
    {list.value.unavailableCount>0&&<p className="muted">{plural(list.value.unavailableCount,'document illisible n’est pas affiché','documents illisibles ne sont pas affichés')}.</p>}
    {attachError?null:!courseReady?<LoadingState>Application du filtre…</LoadingState>:<>
      <p className="sr-only" role="status">{plural(visible.length,'document')} affiché{visible.length>1?'s':''}</p>
      {!visible.length?<EmptyState illustration="moon" title="Aucun document ne correspond">
        {courseId?'Aucun document n’est rattaché à ce cours avec ce type.':'Essaie un autre type.'}</EmptyState>
      :<ul className="documents-grid" aria-label="Documents">{visible.map(source=><li key={source.id}><DocumentCard source={source}/></li>)}</ul>}
    </>}
  </div>;
}

function DocumentCard({source}:{source:Source}){
  const kind=documentKind(source),Icon=kindIcons[kind];
  const name=sourceDisplayName(source),readable=source.status==='ready'||source.status==='partial';
  return <article className="document-card card" aria-label={name}>
    <span className={'document-card-icon is-'+kind} aria-hidden="true"><Icon/></span>
    <div className="document-card-body">
      <span className="muted">{documentKindLabels[kind]}{date(source.createdAt)?' · '+date(source.createdAt):''}</span>
      <h3><Link to="/sources/$sourceId" params={{sourceId:source.id}} search={{}} className="stretched">{name}</Link></h3>
      {source.status!=='ready'&&<span className={'pill '+(readable?'warn':'danger')}>{statusLabels[source.status]}</span>}
      {readable&&<Link to="/creer" search={{sourceId:source.id}} className="text-button document-card-create" aria-label={'Créer un cours avec « '+name+' »'}><Sparkles aria-hidden="true"/>Créer un cours</Link>}
    </div>
  </article>;
}
