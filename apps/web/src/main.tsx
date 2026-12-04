import {createContext,useContext,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {createRootRoute,createRoute,createRouter,Link,Outlet,redirect,RouterProvider} from '@tanstack/react-router';
import {errorMessage,importDocument,importText,listSources,prepareSource,readOriginalText,readSource,sourceOriginal,type OutlineEntry,type PreparedDocument,type Source,type SourceRef,type SourceStatus,type TextRange} from './api';
import {BookReader,readBookSearch,bookReaderRoute,isBookKind} from './books/BookReader';
import {TypedGraph,typedGraphRoute,typedGraphSearch} from './knowledge-graph/TypedGraph';
import {StudyReviewsPage} from './study-reviews/StudyReviewsPage';
import {reviewsRoute,scopeSearch} from './study-reviews/model';
import {SourceAttachmentsPanel} from './source-attachments/Panels';
import {DashboardPage} from './dashboard/DashboardPage';
import {WorkspacePage} from './workspace/WorkspacePage';
import {LibraryTreePage} from './library-tree/LibraryTreePage';
import {readScope,scopeQuery} from './library-tree/tree-model';
import {CourseReader,courseReaderRoute} from './course-reader/CourseReader';
import {readReaderSearch} from './course-reader/model';
import {imageAccept,imageFileError,imageLimitMiB,isPreviewableImageType} from './image-model';
import {formatMediaTime,isMediaKind,mediaAccept,mediaFileError,mediaKind,mediaLimitMiB,validMediaTime} from './media-model';
import {DomainsPage} from './domains';
import {mapSearch,RelationMap} from './maps/RelationMap';
import {LearningActivityPage} from './activity/LearningActivityPage';
import {learningActivitySearch} from './activity/learning-activity';
import {SummaryPanel} from './summaries/SummaryPanel';
import {blockTarget,isPdfSourceKind,uniquePreparedBlocks} from './summaries/SourceSummaryCitations';
import {ConceptCandidatesPanel} from './concepts/ConceptCandidatesPanel';
import {LinkedNotionPage} from './domains/LinkedNotionPage';
import './style.css';

type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const statusLabel:Record<SourceStatus,string>={ready:'Prêt',partial:'Partiel',empty:'Vide',error:'Erreur'};
const limitLabels:Record<string,string>={
  SCANNED_DOCUMENT_DETECTED:'Le PDF semble numérisé ; aucun texte sélectionnable n’a été détecté.',
  OCR_PARTIAL:'La reconnaissance de texte n’a traité qu’une partie du document.',
  OCR_UNAVAILABLE:'La reconnaissance de texte n’est pas disponible.',
  TRANSCRIPTION_PARTIAL:'La transcription est incomplète ou aucun passage parlé n’a pu être confirmé.',
  UNREADABLE_ZONE:'Une zone n’a pas pu être lue.',
  UNSUPPORTED_FORMAT:'Une partie du fichier n’a pas été reconnue.',
};
const kindLabels:Record<string,string>={
  cover:'Couverture',title:'Titre',chapter_title:'Titre de chapitre',section_title:'Titre de section',
  chapter:'Chapitre',section:'Section',page:'Page',transcript:'Transcription',timestamp_segment:'Passage horodaté',paragraph:'Paragraphe',list:'Liste',table:'Tableau',
  quote:'Citation',appendix:'Annexe',footnote:'Note',image:'Image',
};
const dateFormat=new Intl.DateTimeFormat('fr-FR',{year:'numeric',month:'short',day:'numeric'});
const contextLimit=2000;
const readContext=(value:unknown)=>typeof value==='string'?value.trim().slice(0,contextLimit):'';
const query=(context:string)=>context?{context}:{context:undefined};

function Icon({kind,className}:{kind:'book'|'file'|'upload'|'arrow'|'external'|'filter';className?:string}){
  const paths={
    book:'M12 5c-2.6-2-5.8-2.5-9-1.6v14.8c3.2-.9 6.4-.4 9 1.6m0-14.8c2.6-2 5.8-2.5 9-1.6v14.8c-3.2-.9-6.4-.4-9 1.6m0-14.8v14.8',
    file:'M13.5 3.5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.5m-6.5-6.5L20 10m-6.5-6.5V10H20M8 14h8m-8 3h6',
    upload:'M4 16.5v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3M12 16V4m-5 5 5-5 5 5',
    arrow:'m9 6 6 6-6 6',
    external:'M13 4h7v7m0-7-9 9m7-1v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h7',
    filter:'M4 7h16M7 12h10m-7 5h4',
  };
  return <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]}/></svg>;
}

function Badge({status}:{status:SourceStatus}){
  return <span className={'badge badge-'+status}><span aria-hidden="true"/>{statusLabel[status]??'État inconnu'}</span>;
}
function Loading({children}:{children:ReactNode}){
  return <div className="notice" role="status"><span className="spinner" aria-hidden="true"/>{children}</div>;
}
function ErrorNotice({children,retry}:{children:ReactNode;retry?:()=>void}){
  return <div className="notice notice-error" role="alert"><p>{children}</p>{retry&&<button type="button" className="secondary" onClick={retry}>Réessayer</button>}</div>;
}
function formatDate(raw:string){
  const date=new Date(raw);
  return Number.isNaN(date.getTime())?'Date non disponible':dateFormat.format(date);
}
const documentName=(source:Source)=>source.kind==='text'?source.title||'Texte sans titre':source.filename;
function ContextLabel({value}:{value:string|null}){return <>{value||'Bibliothèque générale'}</>;}

function RootShell(){
  return <>
    <a className="skip" href="#contenu">Aller au contenu</a>
    <header className="appbar">
      <div className="appbar-inner">
        <Link to="/sources" search={query('')} className="brand"><span className="brand-icon"><Icon kind="book"/></span><span>Knowledge</span></Link>
        <nav className="top-label workspace-nav" aria-label="Bibliothèque"><Link to="/domains">Domaines</Link><Link to="/sources" search={query('')}>Sources</Link><Link to="/workspace">Mon espace</Link><Link className="library-tree-nav" to="/library-tree" search={{}}>Arbre</Link></nav>
      </div>
    </header>
    <main id="contenu" tabIndex={-1} className="shell"><Outlet/></main>
  </>;
}

const rootRoute=createRootRoute({component:RootShell,notFoundComponent:()=>(
  <section className="panel error-page"><h1>Page introuvable</h1><p>Cette adresse ne correspond à aucune vue de Knowledge.</p><Link to="/sources" search={query('')} className="secondary">Retour aux sources</Link></section>
)});
const indexRoute=createRoute({getParentRoute:()=>rootRoute,path:'/',beforeLoad:()=>{throw redirect({to:'/sources',search:query(''),replace:true});}});
const sourcesRoute=createRoute({
  getParentRoute:()=>rootRoute,path:'/sources',
  validateSearch:(raw:Record<string,unknown>)=>query(readContext(raw.context)),
  component:Sources,
});
const libraryRoute=createRoute({getParentRoute:()=>sourcesRoute,path:'/',component:LibraryIntro});
const detailRoute=createRoute({getParentRoute:()=>sourcesRoute,path:'$sourceId',component:SourceDetail});
const bookRoute=createRoute({getParentRoute:()=>rootRoute,path:bookReaderRoute,validateSearch:readBookSearch,component:SourceBookReader});
function SourceBookReader(){
  const {sourceId}=bookRoute.useParams(),selection=bookRoute.useSearch();
  return <BookReader key={sourceId+'\u0000'+(selection.context??'')} sourceId={sourceId} selection={selection}/>;
}
const activityRoute=createRoute({getParentRoute:()=>rootRoute,path:'/learning-activity',validateSearch:learningActivitySearch,component:ActivityScreen});
function ActivityScreen(){return <LearningActivityPage filter={activityRoute.useSearch()}/>;}
const domainsRoute=createRoute({getParentRoute:()=>rootRoute,path:'/domains',component:DomainsPage});
const workspaceRoute=createRoute({getParentRoute:()=>rootRoute,path:'/workspace',component:WorkspacePage});
const dashboardRoute=createRoute({getParentRoute:()=>rootRoute,path:'/dashboard',component:DashboardPage});
const libraryTreeRoute=createRoute({getParentRoute:()=>rootRoute,path:'/library-tree',validateSearch:readScope,component:LibraryTree});
function LibraryTree(){
  const scope=libraryTreeRoute.useSearch();
  return <LibraryTreePage key={scopeQuery(scope)} scope={scope}/>;
}
const readerRoute=createRoute({getParentRoute:()=>rootRoute,path:courseReaderRoute,validateSearch:readReaderSearch,component:CourseReaderRoute});
function CourseReaderRoute(){
  const scope=readerRoute.useParams(),selection=readerRoute.useSearch();
  return <CourseReader key={scope.domainId+'/'+scope.courseId} scope={scope} selection={selection}/>;
}
const linkedNotionRoute=createRoute({getParentRoute:()=>rootRoute,path:'/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId',component:LinkedNotion});
function LinkedNotion(){
  const params=linkedNotionRoute.useParams();
  return <LinkedNotionPage key={params.notionId} identity={params}/>;
}
const relationMapRoute=createRoute({getParentRoute:()=>rootRoute,path:'/notion-map',validateSearch:mapSearch,component:RelationMapScreen});
function RelationMapScreen(){return <RelationMap scope={relationMapRoute.useSearch()}/>;}
const typedMapRoute=createRoute({getParentRoute:()=>rootRoute,path:typedGraphRoute,validateSearch:typedGraphSearch,component:TypedMapScreen});
function TypedMapScreen(){return <TypedGraph scope={typedMapRoute.useSearch()}/>;}
const studyReviewsRoute=createRoute({getParentRoute:()=>rootRoute,path:reviewsRoute,validateSearch:scopeSearch,component:StudyReviewsScreen});
function StudyReviewsScreen(){
  const scope=studyReviewsRoute.useSearch();
  return <StudyReviewsPage key={JSON.stringify(scope)} scope={scope}/>;
}
const router=createRouter({routeTree:rootRoute.addChildren([indexRoute,domainsRoute,readerRoute,activityRoute,libraryTreeRoute,workspaceRoute,dashboardRoute,studyReviewsRoute,linkedNotionRoute,relationMapRoute,typedMapRoute,bookRoute,sourcesRoute.addChildren([libraryRoute,detailRoute])]),scrollRestoration:true});
declare module '@tanstack/react-router' {interface Register {router:typeof router}}

const refreshContext=createContext<()=>void>(()=>{});
function Sources(){
  const {context}=sourcesRoute.useSearch();
  const scope=context??'';
  const [inventory,setInventory]=useState<Load<{sources:Source[];unavailableCount:number}>>({state:'loading'});
  const [revision,setRevision]=useState(0);
  const refresh=()=>setRevision(value=>value+1);
  const active=useRef(scope);
  active.current=scope;
  const navigate=sourcesRoute.useNavigate();
  useEffect(()=>{
    const controller=new AbortController();
    setInventory({state:'loading'});
    listSources(scope,controller.signal)
      .then(sources=>{if(!controller.signal.aborted)setInventory({state:'ready',value:sources});})
      .catch(error=>{if(!controller.signal.aborted)setInventory({state:'error',message:errorMessage(error)});});
    return ()=>controller.abort();
  },[scope,revision]);
  function changeContext(value:string){
    void navigate({to:'/sources',search:query(value)});
  }
  async function afterImport(source:Source,initialScope:string){
    refresh();
    if(active.current!==initialScope)return;
    const dest=source.context??'';
    await navigate({to:'/sources/$sourceId',params:{sourceId:source.id},search:query(dest)});
  }
  return <refreshContext.Provider value={refresh}>
    <section className="page-title" aria-labelledby="titre-sources">
      <p className="eyebrow"><span aria-hidden="true"/>Bibliothèque</p>
      <h1 id="titre-sources">Sources</h1>
      <p>Importe tes sources, retrouve le texte préparé et remonte jusqu’à la source d’origine.</p>
    </section>
    <div className="workspace">
      <aside className="library-column" aria-label="Bibliothèque de sources">
        <ImportForm key={scope} scope={scope} onImported={afterImport}/>
        <section className="panel library-panel" aria-labelledby="liste-titre" aria-busy={inventory.state==='loading'}>
          <div className="split"><div><p className="section-kicker">Documents</p><h2 id="liste-titre">Sources importées</h2></div>
            {inventory.state==='ready'&&<span className="count" aria-label={inventory.value.sources.length+' sources'}>{inventory.value.sources.length}</span>}
          </div>
          <ContextFilter key={scope} scope={scope} onApply={changeContext}/>
          {inventory.state==='loading'&&<Loading>Chargement des sources…</Loading>}
          {inventory.state==='error'&&<ErrorNotice retry={refresh}>{inventory.message}</ErrorNotice>}
          {inventory.state==='ready'&&inventory.value.unavailableCount>0&&<p className="notice" role="status">Données locales illisibles pour {inventory.value.unavailableCount} source(s). Les autres sources restent disponibles.</p>}
          {inventory.state==='ready'&&(inventory.value.sources.length
            ?<ul className="documents">{inventory.value.sources.map(source=><li key={source.id}>
              <Link to="/sources/$sourceId" params={{sourceId:source.id}} search={query(scope)} className="document-link" activeProps={{'aria-current':'page'}}>
                <span className="file-icon"><Icon kind="file"/></span>
                <span className="source-list-text"><strong>{documentName(source)}</strong><small><ContextLabel value={source.context}/></small></span>
                <Badge status={source.status}/>
              </Link>
            </li>)}</ul>
            :<p className="empty-list">{scope?'Aucune source dans ce contexte.':'Aucune source importée.'}</p>)}
        </section>
      </aside>
      <div className="reader-column"><Outlet/></div>
    </div>
  </refreshContext.Provider>;
}

function ContextFilter({scope,onApply}:{scope:string;onApply:(s:string)=>void}){
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    onApply(readContext(new FormData(e.currentTarget).get('context-filter')));
  }
  return <form className="scope-form" onSubmit={submit}>
    <div className="field">
      <label htmlFor="context-filter">Filtrer par contexte</label>
      <div className="scope-controls"><input id="context-filter" name="context-filter" defaultValue={scope} placeholder="Tous les contextes" maxLength={contextLimit}/>
        <button type="submit" className="icon-button" aria-label="Appliquer le filtre"><Icon kind="filter"/></button></div>
    </div>
    {scope&&<button type="button" className="text-button" onClick={()=>onApply('')}>Voir tous les contextes</button>}
  </form>;
}

function ImportForm({scope,onImported}:{scope:string;onImported:(source:Source,scope:string)=>Promise<void>}){
  const [loading,setLoading]=useState(false),[failure,setFailure]=useState('');
  const [mode,setMode]=useState<'pdf'|'text'|'docx'|'media'|'image'>('pdf');
  function select(kind:'pdf'|'text'|'docx'|'media'|'image'){setMode(kind);setFailure('');}
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(loading)return;
    const form=e.currentTarget, values=new FormData(form);
    const file=values.get('file');
    setFailure('');
    const raw=values.get('text');
    if(mode!=='text'){
      if(!(file instanceof File)||!file.size){setFailure('Choisis un fichier non vide.');return;}
      if(mode==='media'){
        const issue=mediaFileError(file);
        if(issue){setFailure(issue);return;}
      }else if(mode==='image'){
        const issue=imageFileError(file);
        if(issue){setFailure(issue);return;}
      }else if(!(mode==='pdf'?/\.pdf$/i:/\.docx$/i).test(file.name)){setFailure(mode==='pdf'?'Choisis un fichier dont l’extension est .pdf.':'Choisis un document .docx. Pour un ancien document .doc, enregistre-le au format .docx.');return;}
    }else if(typeof raw!=='string'||!raw.trim()){setFailure('Saisis ou colle un texte non vide.');return;}
    setLoading(true);
    try{
      const context=readContext(values.get('context'));
      const source=mode==='text'?await importText(raw as string,readContext(values.get('title')),context)
        :await importDocument(file as File,context,mode==='media'?mediaKind((file as File).name)!:mode);
      form.reset();
      await onImported(source,scope);
    }catch(error){setFailure(errorMessage(error));}
    finally{setLoading(false);}
  }
  return <section className="panel import-panel" aria-labelledby="import-titre">
    <div className="split"><div><p className="section-kicker">Nouvelle source</p><h2 id="import-titre">Importer un document</h2></div><span className="file-icon"><Icon kind="upload"/></span></div>
    <form className="upload-form" onSubmit={submit}>
      <div className="format-selector" role="group" aria-label="Format de la source">
        <button type="button" aria-pressed={mode==='pdf'} disabled={loading} onClick={()=>select('pdf')}>PDF</button>
        <button type="button" aria-pressed={mode==='docx'} disabled={loading} onClick={()=>select('docx')}>Word (.docx)</button>
        <button type="button" aria-pressed={mode==='text'} disabled={loading} onClick={()=>select('text')}>Texte brut</button>
        <button type="button" aria-pressed={mode==='media'} disabled={loading} onClick={()=>select('media')}>Audio ou vidéo</button>
        <button type="button" aria-pressed={mode==='image'} disabled={loading} onClick={()=>select('image')}>Image</button>
      </div>
      <div className="field" hidden={mode==='text'}><label htmlFor="file">{mode==='docx'?'Fichier Word (.docx)':mode==='media'?'Fichier audio ou vidéo':mode==='image'?'Fichier image':'Fichier PDF'}</label>
        <input key={mode} id="file" name="file" type="file" accept={mode==='docx'?'.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document':mode==='media'?mediaAccept:mode==='image'?imageAccept:'.pdf,application/pdf'} required={mode!=='text'} disabled={loading||mode==='text'} aria-describedby={mode==='docx'?'docx-help':mode==='media'?'media-help':mode==='image'?'image-help':undefined}/>
        {mode==='image'&&<small id="image-help">PNG ou JPEG local, jusqu’à {imageLimitMiB} Mio. Le texte peut être reconnu, mais les schémas ne sont pas interprétés.</small>}
        {mode==='media'&&<small id="media-help">Formats locaux : audio WAV ou vidéo MP4, jusqu’à {mediaLimitMiB} Mio. Le texte est transcrit si la parole est exploitable.</small>}
        {mode==='docx'&&<small id="docx-help">Pour un ancien fichier .doc, enregistre-le d’abord au format .docx.</small>}
      </div>
      <div className="field" hidden={mode!=='text'}><label htmlFor="text-title">Titre du texte</label>
        <input id="text-title" name="title" placeholder="Texte sans titre" maxLength={160} disabled={loading||mode!=='text'}/>
      </div>
      <div className="field" hidden={mode!=='text'}><label htmlFor="source-text">Texte à importer</label>
        <textarea id="source-text" name="text" rows={6} placeholder="Colle ou saisis ton texte…" required={mode==='text'} disabled={loading||mode!=='text'}/>
      </div>
      <div className="field"><label htmlFor="context">Contexte pédagogique</label>
        <input id="context" name="context" placeholder="Bibliothèque générale" defaultValue={scope} maxLength={contextLimit} disabled={loading}/>
        <small>Facultatif. La source sera classée dans ce contexte.</small>
      </div>
      <button className="primary" type="submit" disabled={loading}><Icon kind="upload"/>{loading?'Préparation en cours…':mode==='pdf'?'Importer le PDF':mode==='docx'?'Importer le document Word':mode==='media'?'Importer une vidéo ou un audio':mode==='image'?'Importer une image ou un schéma':'Importer le texte'}</button>
      {loading&&<p className="assist-note" role="status">Le document est envoyé au module de préparation.</p>}
      {failure&&<ErrorNotice>{failure}</ErrorNotice>}
    </form>
  </section>;
}

function LibraryIntro(){
  return <section className="panel reader-intro" aria-labelledby="lecture-titre">
    <div className="illustration" aria-hidden="true"><div className="illustration-lines"/><div className="illustration-card"><Icon kind="book"/><i/><i/><i/></div><span>PDF</span></div>
    <p className="eyebrow">Espace de lecture</p>
    <h2 id="lecture-titre">Tes documents, côté lecture</h2>
    <p>Ouvre une source importée pour consulter le texte extrait, la structure détectée et les références aux pages.</p>
    <span className="hint"><Icon kind="file"/> Les originaux restent consultables après import.</span>
  </section>;
}

function cleanError(error:Source['error']){
  return (typeof error==='string'?error:error?.message)||'La préparation n’a pas abouti. Relance-la depuis l’original.';
}

function SourceDetail(){
  const {sourceId}=detailRoute.useParams();
  const {context}=detailRoute.useSearch();
  // Reset local preparation state when moving between sources, even if a request is still in flight.
  return <DocumentReader key={sourceId+'\u0000'+(context??'')} id={sourceId} scope={context??''}/>;
}
function DocumentReader({id,scope}:{id:string;scope:string}){
  const [doc,setDoc]=useState<Load<Source>>({state:'loading'});
  const [reload,setReload]=useState(0),[preparing,setPreparing]=useState(false),[failure,setFailure]=useState('');
  const [outline,setOutline]=useState<'summary'|'consult'|'ignored'>('summary');
  const [outlineFocus,setOutlineFocus]=useState(0);
  const outlineHeading=useRef<HTMLHeadingElement>(null),detectButton=useRef<HTMLButtonElement>(null);
  const refreshList=useContext(refreshContext);
  const alive=useRef(false);
  const preparingNow=useRef(false),preparationGeneration=useRef(0);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setDoc({state:'loading'});
    readSource(id,controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      if(scope&&result.context!==scope){
        setDoc({state:'error',message:'Cette source ne fait pas partie du contexte affiché.'});
      }else setDoc({state:'ready',value:result});
    }).catch(error=>{if(!controller.signal.aborted)setDoc({state:'error',message:errorMessage(error)});});
    return ()=>controller.abort();
  },[id,scope,reload]);
  const loaded=doc.state==='ready';
  useEffect(()=>{if(loaded)heading.current?.focus({preventScroll:true});},[loaded]);
  useEffect(()=>{if(outlineFocus)outlineHeading.current?.focus();},[outlineFocus]);
  async function reloadAttachmentPreparation(signal:AbortSignal){
    if(preparingNow.current)throw new Error('Une préparation est en cours.');
    const generation=preparationGeneration.current;
    const result=await readSource(id,signal);
    if(signal.aborted||!alive.current)return;
    if(generation!==preparationGeneration.current||preparingNow.current)throw new Error('La préparation a changé pendant le rechargement.');
    if(result.id!==id||(scope&&result.context!==scope))throw new Error('Le passage ne fait plus partie du contexte affiché.');
    setDoc({state:'ready',value:result});
  }
  async function retry(){
    if(preparingNow.current)return;
    preparingNow.current=true;preparationGeneration.current++;
    setFailure('');
    setPreparing(true);
    try{
      const result=await prepareSource(id);
      if(alive.current){
        if(scope&&result.context!==scope)setDoc({state:'error',message:'Cette source ne fait pas partie du contexte affiché.'});
        else setDoc({state:'ready',value:result});
      }
      refreshList();
    }catch(error){if(alive.current)setFailure(errorMessage(error));}
    finally{preparingNow.current=false;if(alive.current)setPreparing(false);}
  }
  async function detectOutline(force=false){
    if(doc.state!=='ready'||preparing)return;
    const needsPreparation=force||!doc.value.prepared;
    setOutline('consult');
    if(needsPreparation)await retry();
    if(alive.current)setOutlineFocus(count=>count+1);
  }
  function ignoreOutline(){
    setOutline('ignored');
    detectButton.current?.focus();
  }
  if(doc.state==='loading')return <section className="panel reader"><Loading>Chargement du document…</Loading></section>;
  if(doc.state==='error')return <section className="panel reader">
    <h2>Source indisponible</h2><ErrorNotice retry={()=>setReload(value=>value+1)}>{doc.message}</ErrorNotice>
    <Link to="/sources" search={query(scope)} className="text-button">Retour aux sources</Link>
  </section>;
  const source=doc.value;
  const isText=source.kind==='text';
  const isDocx=source.kind==='docx';
  const isMedia=isMediaKind(source.kind);
  const isImage=source.kind==='image';
  return <article className="panel reader" aria-labelledby="document-titre" aria-busy={preparing}>
    <div className="reader-header">
      <div className="reader-reader-label"><Icon kind="file"/><span>{isText?'Texte brut':isDocx?'Document Word':source.kind==='audio'?'Audio WAV':source.kind==='video'?'Vidéo MP4':isImage?'Image':'Document PDF'}</span><Badge status={source.status}/></div>
      <h2 id="document-titre" ref={heading} tabIndex={-1}>{documentName(source)}</h2>
      <p><ContextLabel value={source.context}/><span className="metadata-dot" aria-hidden="true">·</span><time dateTime={source.createdAt}>{formatDate(source.createdAt)}</time></p>
      {isMedia&&validMediaTime(source.prepared?.metadata?.durationSec)&&<p>Durée : {formatMediaTime(source.prepared.metadata.durationSec)}</p>}
      <div className="reader-actions">
        {isMedia?<a className="primary" download href={sourceOriginal(source.id)}>{source.kind==='audio'?'Télécharger l’audio original':'Télécharger la vidéo originale'}</a>
          :isImage?<a className="primary" download href={sourceOriginal(source.id)}>Télécharger l’image originale</a>
          :<a className="primary" target="_blank" rel="noopener noreferrer" href={sourceOriginal(source.id)}>{isText?'Consulter le texte original':isDocx?'Télécharger le document Word original':'Consulter le PDF original'} <Icon kind="external"/></a>}
        <button className="secondary" type="button" disabled={preparing} onClick={()=>void retry()}>{preparing?'Préparation en cours…':'Relancer la préparation'}</button>
        {isBookKind(source.kind)&&<Link className="secondary" to={bookReaderRoute} params={{sourceId:source.id}} search={query(scope)}>Ouvrir la lecture complète</Link>}
        {!isMedia&&!isImage&&<button className="secondary" type="button" ref={detectButton} aria-controls="plan-source" disabled={preparing}
          onClick={()=>void detectOutline()}>Détecter les chapitres et sections</button>}
      </div>
    </div>
    {preparing&&<Loading>Préparation du document en cours…</Loading>}
    {failure&&<ErrorNotice>{failure}</ErrorNotice>}
    {source.status==='error'&&<ErrorNotice>{cleanError(source.error)}</ErrorNotice>}
    {source.status==='partial'&&<div className="notice notice-warning" role="status">{isMedia?'La transcription est partielle. Voici les passages disponibles.':isImage?'La reconnaissance de texte est partielle. Voici le texte disponible.':'La préparation est partielle. Voici le contenu disponible.'}</div>}
    {source.status==='empty'&&<div className="notice" role="status">{isMedia?'Aucune transcription exploitable n’est disponible. Le média original reste téléchargeable.':isImage?'Aucun texte exploitable n’a été reconnu. L’image originale reste disponible.':<>Aucun contenu extrait n’est disponible. {isText?'Le texte original reste consultable.':isDocx?'Le document Word original reste téléchargeable.':'Le PDF original reste consultable.'}</>}</div>}
    {isImage&&<OriginalImage source={source}/>}
    <SourceAttachmentsPanel source={source} preparing={preparing} reloadPreparation={reloadAttachmentPreparation}/>
    {isText&&<OriginalTextPanel id={source.id}/>}
    {!isMedia&&!isImage&&(source.prepared||outline!=='summary')?<section className="document-outline" id="plan-source" aria-labelledby="plan-titre">
      <h3 id="plan-titre" ref={outlineHeading} tabIndex={-1}>Structure détectée</h3>
      {outline==='ignored'?<><p className="assist-note">Structure mise de côté pour cette consultation. La source et le résultat S1 sont conservés.</p>
        <button className="text-button" type="button" onClick={()=>void detectOutline()}>Revoir la structure</button></>:<>
        <p className="assist-note">Plan transmis par S1. Aucun chapitre ni aucune section du cours n’est créé automatiquement.</p>
        {preparing&&outline==='consult'&&!source.prepared?<p role="status" className="assist-note">Détection de structure en cours…</p>
          :<DetectedOutline source={source}/>}
        {outline==='consult'&&<div className="reader-actions">
          <button className="secondary" type="button" disabled={preparing} onClick={()=>void detectOutline(true)}>Relancer la détection</button>
          <button className="text-button" type="button" disabled={preparing} onClick={ignoreOutline}>Ignorer la structure</button>
        </div>}
      </>}
    </section>:null}
    {source.prepared&&<PreparedSections id={source.id} prepared={source.prepared} kind={source.kind}/>}
    <SummaryPanel key={source.id} sourceId={source.id} preparation={source.prepared} sourceKind={source.kind}/>
    <ConceptCandidatesPanel key={source.id} source={source}/>
    {!source.prepared&&source.status==='ready'&&<div className="notice" role="status">Aucun résultat n’est enregistré pour cette source. Relance la préparation pour obtenir le contenu.</div>}
  </article>;
}

function OriginalImage({source}:{source:Source}){
  const [unavailable,setUnavailable]=useState(false);
  return <section className="source-image" aria-labelledby="titre-image-originale">
    <h3 id="titre-image-originale">Image originale</h3>
    <p className="assist-note">La reconnaissance optique de caractères (OCR) extrait du texte visible ; elle n’interprète ni les graphiques ni les relations d’un schéma.</p>
    {!unavailable&&isPreviewableImageType(source.mimeType)
      ?<img src={sourceOriginal(source.id)} alt={'Image originale « '+source.filename+' »'} referrerPolicy="no-referrer"
        decoding="async" loading="lazy" onError={()=>setUnavailable(true)}/>
      :<p className="assist-note">L’aperçu n’est pas disponible. Tu peux conserver l’image en la téléchargeant.</p>}
  </section>;
}
function OriginalTextPanel({id}:{id:string}){
  const [opened,setOpened]=useState(false);
  const [original,setOriginal]=useState<Load<string>>({state:'loading'});
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!opened||original.state==='ready')return;
    const controller=new AbortController();
    setOriginal({state:'loading'});
    readOriginalText(id,controller.signal).then(result=>{
      if(!controller.signal.aborted)setOriginal({state:'ready',value:result});
    }).catch(error=>{
      if(!controller.signal.aborted)setOriginal({state:'error',message:errorMessage(error)});
    });
    return ()=>controller.abort();
  },[opened,id,attempt]);
  return <details className="original-text" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary>Afficher le texte original dans Knowledge</summary>
    {opened&&(original.state==='loading'?<Loading>Chargement de l’original…</Loading>
      :original.state==='error'?<ErrorNotice retry={()=>setAttempt(value=>value+1)}>{original.message}</ErrorNotice>
      :<div className="extracted" aria-label="Texte original">{original.value}</div>)}
  </details>;
}
function validPage(page:unknown):page is number{
  return typeof page==='number'&&Number.isSafeInteger(page)&&page>0;
}
function PageReference({id,page}:{id:string;page:unknown}){
  return validPage(page)?<a className="reference" href={sourceOriginal(id,page)} target="_blank" rel="noopener noreferrer">Page {page}<Icon kind="external"/></a>:null;
}
type OutlineNode={entry:OutlineEntry;level:number;order:number;children:OutlineNode[]};
function outlineHierarchy(entries:OutlineEntry[]){
  const root:OutlineNode[]=[], stack:OutlineNode[]=[];
  for(const [order,entry] of entries.entries()){
    const raw=entry.level;
    const level=typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>0?Math.min(raw,6):1;
    const node:OutlineNode={entry,level,order,children:[]};
    while(stack.length&&stack[stack.length-1]!.level>=level)stack.pop();
    const parent=stack[stack.length-1];
    (parent?parent.children:root).push(node);
    stack.push(node);
  }
  return root;
}
function DetectedOutline({source}:{source:Source}){
  const entries=source.prepared?.tableOfContents;
  if(!entries?.length)return <p className="assist-note">Aucune structure n’a été renvoyée par S1. Tu peux examiner l’original ou relancer la détection.</p>;
  const blocks=uniquePreparedBlocks(source.prepared?.blocks),pdf=isPdfSourceKind(source.kind);
  function group(nodes:OutlineNode[]){
    return <ol className="outline">{nodes.map(({entry,order,children})=>{
      const type=kindLabels[entry.kind??''];
      return <li key={order}><div className="outline-entry">
        <span><strong>{entry.title||type||'Élément sans titre'}</strong>{entry.title&&type&&<small>{type}</small>}</span>
        {pdf&&validPage(entry.sourceRef?.page)?<PageReference id={source.id} page={entry.sourceRef.page}/>
          :entry.blockId&&blocks.get(entry.blockId)?<button className="reference" type="button" onClick={()=>{
            const target=document.getElementById(blockTarget(entry.blockId!));
            target?.focus();
          }}>Consulter le bloc {entry.blockId}</button>:null}
      </div>{children.length>0&&group(children)}</li>;
    })}</ol>;
  }
  return group(outlineHierarchy(entries));
}
function MediaTimeReference({sourceRef}:{sourceRef?:SourceRef}){
  const from=sourceRef?.timestampStartSec,to=sourceRef?.timestampEndSec;
  return validMediaTime(from)?<span className="media-time-reference">Repère média : {formatMediaTime(from)}
    {validMediaTime(to)&&to>from?' à '+formatMediaTime(to):''}</span>:null;
}
function PreparedSections({id,prepared,kind}:{id:string;prepared:PreparedDocument;kind:Source['kind']}){
  const media=isMediaKind(kind),image=kind==='image',pdf=isPdfSourceKind(kind);
  const {fullText:text,blocks,processingLimits:limits}=prepared;
  const textBox=useRef<HTMLDivElement>(null);
  function rangeIsUsable(range:TextRange|undefined):range is TextRange{
    return !!text&&!!range&&range.unit==='character'&&Number.isSafeInteger(range.start)&&Number.isSafeInteger(range.end)
      &&range.start>=0&&range.end>range.start&&range.end<=text.length;
  }
  function showPassage(range:TextRange){
    const box=textBox.current, node=box?.firstChild;
    if(!box||!(node instanceof Text)||range.end>node.length)return;
    box.focus({preventScroll:true});
    const marker=document.createRange();
    marker.setStart(node,range.start);marker.setEnd(node,range.end);
    const selection=window.getSelection();
    selection?.removeAllRanges();selection?.addRange(marker);
    // Keep the passage itself visible for long prepared text, without animating or changing the route.
    const passage=marker.getBoundingClientRect();
    window.scrollBy(0,passage.top-Math.min(120,window.innerHeight/4));
  }
  return <div className="prepared">
    {!!limits?.length&&<section aria-labelledby="limites-titre" className="limits">
      <h3 id="limites-titre">Limites de la préparation</h3>
      <ul>{limits.map((limit,i)=><li key={limit.code+'-'+i}>
        <span>{limitLabels[limit.code]??(limit.message||'La préparation comporte une limite non détaillée.')}</span>
        {media?<MediaTimeReference sourceRef={limit.sourceRef}/>:pdf?<PageReference id={id} page={limit.sourceRef?.page}/>:null}
      </li>)}</ul>
    </section>}
    <section aria-labelledby="texte-titre">
      <h3 id="texte-titre">{media?'Transcription':image?'Texte reconnu (OCR)':'Texte extrait'}</h3>
      {typeof prepared.metadata?.wordCount==='number'&&Number.isSafeInteger(prepared.metadata.wordCount)&&prepared.metadata.wordCount>=0
        &&<p className="assist-note">{prepared.metadata.wordCount.toLocaleString('fr-FR')} mots (préparation S1)</p>}
      {text?.trim()?<div className="extracted" aria-label="Contenu du texte extrait" ref={textBox} tabIndex={-1}>{text}</div>
        :<p className="assist-note">Aucun texte n’a été renvoyé.</p>}
    </section>
    <section aria-labelledby="blocs-titre">
      <h3 id="blocs-titre">{media?'Passages et repères temporels':'Blocs et références'}</h3>
      {media&&blocks?.some(block=>validMediaTime(block.sourceRef?.timestampStartSec))&&<p className="assist-note">Les repères proviennent de S1 et correspondent aux positions dans le média original.</p>}
      {blocks?.length?<ol className="blocks">{blocks.map((block,i)=><li key={block.blockId||i} id={blockTarget(block.blockId)} tabIndex={-1}>
        <div><code>{block.blockId}</code>{block.kind&&kindLabels[block.kind]&&<small>{kindLabels[block.kind]}</small>}{media?<MediaTimeReference sourceRef={block.sourceRef}/>:image
          ?block.sourceRef?.elementType==='image'?<a className="reference" href="#titre-image-originale">Image d’origine</a>:null
          :pdf?<PageReference id={id} page={block.sourceRef?.page}/>:null}
          {!(pdf&&validPage(block.sourceRef?.page))&&rangeIsUsable(block.fullTextRange)&&<button type="button" className="reference"
            onClick={()=>showPassage(block.fullTextRange!)}>Repérer le passage dans le texte extrait</button>}</div>
        {block.text?.trim()?<p>{block.text}</p>:<p className="assist-note">Aucun texte associé à ce bloc.</p>}
      </li>)}</ol>:<p className="assist-note">Aucun bloc n’a été renvoyé.</p>}
    </section>
  </div>;
}

const root=document.getElementById('root');
if(!root)throw new Error('Point de montage Knowledge introuvable.');
createRoot(root).render(<RouterProvider router={router}/>);
