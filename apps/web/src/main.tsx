import {BookLinearReader} from './BookLinearReader';
import {BookStudyPlan} from './BookStudyPlan';
import {ProgressMap} from './domains/ProgressMap';
import {readMapFocus} from './domains/progress-map-model';
import {createContext,useContext,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {createRootRoute,createRoute,createRouter,Link,Outlet,redirect,RouterProvider,useNavigate,useRouterState} from '@tanstack/react-router';
import {ArrowLeft,FileUp,Globe,Type} from 'lucide-react';
import {acceptedFiles,detectFileKind,fileKindLabels,type FileKind} from './create/creation-model';
import {errorMessage,importDocument,importText,importWebPage,listSources,sourceDisplayName,prepareSource,readOriginalText,readSource,readSourceForCitation,sourceOriginal,type OutlineEntry,type PreparedDocument,type Source,type SourceStatus,type TextRange} from './api';
import {DomainsPage} from './domains';
import {readWorkshopTab,type WorkshopTab} from './domains/workshop-tabs';
import {LinkedNotionPage,notionTabs,type NotionTab} from './domains/LinkedNotionPage';
import {CourseReaderPage} from './domains/CourseReaderPage';
import {SemanticPanels} from './semantic/SemanticPanels';
import {SourceAttachmentsPanel} from './SourceAttachments';
import {RevisionPage,revisionTabs,type RevisionTab} from './RevisionPage';
import {AppShell} from './ui/AppShell';
import {EmptyState} from './ui/States';
import {HomePage} from './pages/HomePage';
import {ProposalsPage} from './proposals/ProposalsPage';
import {ProgressPage,readProgressSearch} from './progress/ProgressPage';
import {SettingsPage,settingsSections,type SettingsSection} from './pages/SettingsPage';
import {CreateCoursePage} from './create/CreateCoursePage';
import {ocrMissing,ocrMissingMessage} from './create/creation-model';
import {LibraryPage,readLibrarySearch} from './library/LibraryPage';
import './style.css';
import './create/create.css';
import {passageLabel} from './ui/wording';
import {applyAppearance} from './ui/preferences';

applyAppearance();

type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const statusLabel:Record<SourceStatus,string>={ready:'Prêt',partial:'Partiel',empty:'Vide',error:'Erreur'};
const limitLabels:Record<string,string>={
  SCANNED_DOCUMENT_DETECTED:'Le PDF semble numérisé ; aucun texte sélectionnable n’a été détecté.',
  OCR_PARTIAL:'La reconnaissance de texte n’a traité qu’une partie du document.',
  OCR_UNAVAILABLE:'La reconnaissance de texte n’est pas disponible.',
  UNREADABLE_ZONE:'Une zone n’a pas pu être lue.',
  UNSUPPORTED_FORMAT:'Une partie du fichier n’a pas été reconnue.',
  TRANSCRIPTION_PARTIAL:'La transcription est incomplète ou n’a pas trouvé de parole exploitable.',
  URL_FETCH_FAILED:'La page web n’a pas pu être récupérée.',
  URL_ACCESS_DENIED:'Le site a refusé l’accès ou renvoyé une page d’erreur au lieu du contenu.',
  URL_JAVASCRIPT_REQUIRED:'La page demande JavaScript ou des cookies ; son contenu n’a pas pu être lu.',
};
const kindLabels:Record<string,string>={
  cover:'Couverture',title:'Titre',chapter_title:'Titre de chapitre',section_title:'Titre de section',
  chapter:'Chapitre',section:'Section',page:'Page',paragraph:'Paragraphe',list:'Liste',table:'Tableau',
  quote:'Citation',appendix:'Annexe',footnote:'Note',image:'Image',transcript:'Transcription',
};
const dateFormat=new Intl.DateTimeFormat('fr-FR',{year:'numeric',month:'short',day:'numeric'});
const contextLimit=2000;
const readContext=(value:unknown)=>typeof value==='string'?value.trim().slice(0,contextLimit):'';
const readPortalId=(value:unknown)=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value)?value:undefined;
type SourceSearch={context?:string;domainId?:string;courseId?:string};
type SourceCitation={block:string;version:string};
const query=(context:string,portal:Pick<SourceSearch,'domainId'|'courseId'>={}):SourceSearch=>({
  ...(context?{context}:{}),...(portal.domainId&&portal.courseId?portal:{}),
});
const domainQuery=(raw:Record<string,unknown>)=>{
  const domainId=readPortalId(raw.domainId),courseId=readPortalId(raw.courseId);
  return domainId&&courseId?{domainId,courseId}:{domainId:undefined,courseId:undefined};
};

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
const documentName=sourceDisplayName;
function ContextLabel({value}:{value:string|null}){return <>{value||'Bibliothèque générale'}</>;}

const rootRoute=createRootRoute({component:AppShell,notFoundComponent:()=>(
  <EmptyState illustration="telescope" title="Page introuvable" action={<Link to="/" className="primary">Revenir à l’accueil</Link>}>Cette adresse ne mène à aucun écran. Le menu te ramène où tu veux.</EmptyState>
)});
const indexRoute=createRoute({getParentRoute:()=>rootRoute,path:'/',component:HomePage});
// E16-US02: new names for existing screens; the older addresses keep working.
const homeAlias=createRoute({getParentRoute:()=>rootRoute,path:'/accueil',beforeLoad:()=>{throw redirect({to:'/',replace:true});}});
const libraryAlias=createRoute({getParentRoute:()=>rootRoute,path:'/bibliotheque',validateSearch:readLibrarySearch,component:LibraryRoutePage});
function LibraryRoutePage(){const {tab}=libraryAlias.useSearch();return <LibraryPage tab={tab}/>;}
const reviseAlias=createRoute({getParentRoute:()=>rootRoute,path:'/reviser',beforeLoad:()=>{throw redirect({to:'/revision',search:{courseId:undefined},replace:true});}});
const progressRoute=createRoute({getParentRoute:()=>rootRoute,path:'/progres',validateSearch:readProgressSearch,component:ProgressRoutePage});
function ProgressRoutePage(){const {tab,courseId}=progressRoute.useSearch();return <ProgressPage tab={tab} courseId={courseId}/>;}
const settingsRoute=createRoute({getParentRoute:()=>rootRoute,path:'/reglages',
  validateSearch:(raw:Record<string,unknown>):{section?:SettingsSection}=>{
    const section=settingsSections.find(item=>item!=='apparence'&&item===raw.section);
    return section?{section}:{};
  },component:Settings});
function Settings(){
  const {section}=settingsRoute.useSearch();
  return <SettingsPage section={section}/>;
}
const proposalsRoute=createRoute({getParentRoute:()=>rootRoute,path:'/propositions',component:ProposalsPage});
const createRouteDef=createRoute({getParentRoute:()=>rootRoute,path:'/creer',
  validateSearch:(raw:Record<string,unknown>):{sourceId?:string}=>{const sourceId=readPortalId(raw.sourceId);return sourceId?{sourceId}:{};},component:CreateRoutePage});
function CreateRoutePage(){const {sourceId}=createRouteDef.useSearch();return <CreateCoursePage sourceId={sourceId}/>;}
const sourcesRoute=createRoute({
  getParentRoute:()=>rootRoute,path:'/sources',
  validateSearch:(raw:Record<string,unknown>)=>query(readContext(raw.context),domainQuery(raw)),
  component:Sources,
});
// E16-US19: the sources index is drawn by the layout itself (import and latest documents).
const libraryRoute=createRoute({getParentRoute:()=>sourcesRoute,path:'/',component:()=>null});
const detailRoute=createRoute({getParentRoute:()=>sourcesRoute,path:'$sourceId',validateSearch:(raw:Record<string,unknown>):Partial<SourceCitation>=>{
  if(typeof raw.block==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(raw.block)&&
    typeof raw.version==='string'&&/^[a-f0-9]{64}$/.test(raw.version))return {block:raw.block,version:raw.version};
  return {};
},component:SourceDetail});
const domainsRoute=createRoute({getParentRoute:()=>rootRoute,path:'/domains',validateSearch:(raw:Record<string,unknown>):{domainId?:string;courseId?:string;nodeId?:string;planSourceId?:string;tab?:Exclude<WorkshopTab,'plan'>}=>{
  const domainId=readPortalId(raw.domainId),courseId=domainId?readPortalId(raw.courseId):undefined;
  // E11-US03: a course created for a book opens its plan with that book already chosen.
  const planSourceId=courseId?readPortalId(raw.planSourceId):undefined;
  // E16-US13: the workshop tab stays in the address; Plan is the default and is left out.
  const tab=courseId?readWorkshopTab(raw.tab):'plan';
  return {domainId,courseId,nodeId:courseId?readPortalId(raw.nodeId):undefined,...(planSourceId?{planSourceId}:{}),...(tab!=='plan'?{tab}:{})};
},component:Domains});
// E16-US18: « Mon espace » is retired; its content lives on the home page, in Progrès and in Réglages.
const localDashboardRoute=createRoute({getParentRoute:()=>rootRoute,path:'/espace',beforeLoad:()=>{throw redirect({to:'/',replace:true});}});
const progressMapRoute=createRoute({getParentRoute:()=>rootRoute,path:'/carte',validateSearch:readMapFocus,component:ProgressMapPage});
function ProgressMapPage(){return <ProgressMap focus={progressMapRoute.useSearch()}/>;}
const revisionRoute=createRoute({getParentRoute:()=>rootRoute,path:'/revision',validateSearch:(raw:Record<string,unknown>):{courseId?:string;notionId?:string;tab?:RevisionTab}=>{
  const courseId=readPortalId(raw.courseId);
  // E16-US15: the chosen tab stays in the address.
  const tab=revisionTabs.find(item=>item===raw.tab);
  return {courseId,notionId:courseId?readPortalId(raw.notionId):undefined,...(tab?{tab}:{})};
},component:Revision});
function Revision(){
  const {courseId,notionId,tab}=revisionRoute.useSearch();
  const navigate=useNavigate();
  return <RevisionPage initialCourseId={courseId} initialNotionId={notionId} initialTab={tab}
    onTab={next=>void navigate({from:'/revision',to:'/revision',search:previous=>({...previous,tab:next}),replace:true,resetScroll:false})}/>;
}
function Domains(){
  const {domainId,courseId,nodeId,planSourceId,tab}=domainsRoute.useSearch();
  return <DomainsPage focusDomainId={domainId} focusCourseId={courseId} focusNodeId={nodeId} planSourceId={planSourceId} tab={tab??'plan'}/>;
}
const linkedNotionRoute=createRoute({getParentRoute:()=>rootRoute,path:'/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId',
  validateSearch:(raw:Record<string,unknown>):{from?:'mind-map';tab?:NotionTab}=>{
    const tab=notionTabs.find(item=>item!=='exercer'&&item===raw.tab);
    return {from:raw.from==='mind-map'?'mind-map':undefined,...(tab?{tab}:{})};
  },component:LinkedNotion});
function LinkedNotion(){
  const params=linkedNotionRoute.useParams(),{from,tab}=linkedNotionRoute.useSearch();
  return <LinkedNotionPage key={JSON.stringify([params.domainId,params.courseId,params.sectionId,params.notionId])} identity={params} fromMindMap={from==='mind-map'} tab={tab}/>;
}
const courseReaderRoute=createRoute({getParentRoute:()=>rootRoute,path:'/domains/$domainId/courses/$courseId',
  validateSearch:(raw:Record<string,unknown>):{sectionId?:string;mode?:'focus'|'tree'|'card'|'mind-map'}=>({
    sectionId:readPortalId(raw.sectionId),mode:raw.mode==='focus'||raw.mode==='tree'||raw.mode==='card'||raw.mode==='mind-map'?raw.mode:undefined,
  }),component:CourseReader});
function CourseReader(){
  const {domainId,courseId}=courseReaderRoute.useParams(),{sectionId,mode}=courseReaderRoute.useSearch();
  return <CourseReaderPage key={domainId+':'+courseId} domainId={domainId} courseId={courseId} sectionId={sectionId} mode={mode}/>;
}
const router=createRouter({routeTree:rootRoute.addChildren([indexRoute,homeAlias,libraryAlias,reviseAlias,progressRoute,settingsRoute,proposalsRoute,createRouteDef,domainsRoute,revisionRoute,localDashboardRoute,progressMapRoute,linkedNotionRoute,courseReaderRoute,sourcesRoute.addChildren([libraryRoute,detailRoute])]),scrollRestoration:true});
declare module '@tanstack/react-router' {interface Register {router:typeof router}}

const refreshContext=createContext<()=>void>(()=>{});
function Sources(){
  const {context,domainId,courseId}=sourcesRoute.useSearch();
  const scope=context??'';
  const portal={domainId,courseId};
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
    void navigate({to:'/sources',search:query(value,portal)});
  }
  async function afterImport(source:Source,initialScope:string){
    refresh();
    if(active.current!==initialScope)return;
    const dest=source.context??'';
    await navigate({to:'/sources/$sourceId',params:{sourceId:source.id},search:query(dest,portal)});
  }
  // E16-US19: the import first, the latest documents as cards; a document opens full width with its outline beside it.
  const reading=useRouterState({select:state=>state.matches.some(match=>match.routeId===detailRoute.id)});
  const sources=inventory.state==='ready'?inventory.value.sources:[];
  const [everything,setEverything]=useState(false);
  const ordered=[...sources].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const recent=everything?ordered:ordered.slice(0,6);
  return <refreshContext.Provider value={refresh}>
    {reading?<nav className="sources-back" aria-label="Documents">
      <Link to="/sources" search={query(scope,portal)} className="text-button"><ArrowLeft aria-hidden="true"/>Importer ou choisir un document</Link>
      <Link to="/bibliotheque" search={{tab:'documents'}} className="text-button">Tous les documents</Link>
      {domainId&&courseId&&<Link to="/domains" search={{domainId,courseId}} className="text-button">Retour au cours</Link>}
    </nav>:<section className="page-title" aria-labelledby="titre-sources">
      <p className="eyebrow"><span aria-hidden="true"/>Bibliothèque</p>
      <h1 id="titre-sources">Documents</h1>
      <p>Importe un document, relis son texte et retrouve l’original quand tu veux.</p>
      {domainId&&courseId&&<><p className="assist-note">Le contexte proposé ci-dessous sert à classer l’import. Le document n’est pas rattaché au cours pour autant : tu peux le réutiliser ailleurs.</p>
        <Link to="/domains" search={{domainId,courseId}} className="text-button">Retour au cours</Link></>}
    </section>}
    {reading&&<div className="sources-reading"><Outlet/></div>}
    {/* Kept mounted while a document is open, so an import in progress still reports its outcome. */}
    <div className="sources-home" hidden={reading}>
      <ImportForm key={scope} scope={scope} onImported={afterImport}/>
      <section className="panel library-panel sources-recent" aria-labelledby="liste-titre" aria-busy={inventory.state==='loading'}>
        <div className="split"><div><p className="section-kicker">Documents</p><h2 id="liste-titre">Derniers documents</h2></div>
          <Link to="/bibliotheque" search={{tab:'documents'}} className="secondary">Tous les documents{inventory.state==='ready'&&!scope?' ('+sources.length+')':''}</Link>
        </div>
        <ContextFilter key={scope} scope={scope} onApply={changeContext}/>
        {inventory.state==='loading'&&<Loading>Chargement des documents…</Loading>}
        {inventory.state==='error'&&<ErrorNotice retry={refresh}>{inventory.message}</ErrorNotice>}
        {inventory.state==='ready'&&inventory.value.unavailableCount>0&&<p className="notice" role="status">{inventory.value.unavailableCount>1?inventory.value.unavailableCount+' documents sont illisibles':'Un document est illisible'}. Les autres restent disponibles.</p>}
        {inventory.state==='ready'&&(recent.length
          ?<ul className="documents document-cards">{recent.map(source=><li key={source.id}>
            <Link to="/sources/$sourceId" params={{sourceId:source.id}} search={query(scope,portal)} className="document-link document-card">
              <span className="file-icon"><Icon kind="file"/></span>
              <span className="source-list-text"><strong>{documentName(source)}</strong><small><ContextLabel value={source.context}/> · {formatDate(source.createdAt)}</small></span>
              <Badge status={source.status}/>
            </Link>
          </li>)}</ul>
          :<p className="empty-list">{scope?'Aucun document dans ce contexte.':'Aucun document importé.'}</p>)}
        {inventory.state==='ready'&&ordered.length>6&&<button type="button" className="text-button" aria-expanded={everything} onClick={()=>setEverything(value=>!value)}>
          {everything?'Ne montrer que les derniers':'Voir les '+(ordered.length-6)+' autres documents'+(scope?' de ce contexte':'')}</button>}
      </section>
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

type ImportWay='file'|'web'|'text';
const importWays:{way:ImportWay;label:string;icon:typeof FileUp}[]=[{way:'file',label:'Fichier',icon:FileUp},{way:'web',label:'Page web',icon:Globe},{way:'text',label:'Texte brut',icon:Type}];
const importLabels:Record<FileKind,string>={pdf:'Importer le PDF',docx:'Importer le document Word',image:'Importer l’image',media:'Importer le fichier audio ou vidéo'};
/** E16-US19: three ways to import, one drop zone that recognises the format by itself (as in « Créer un cours »). */
function ImportForm({scope,onImported}:{scope:string;onImported:(source:Source,scope:string)=>Promise<void>}){
  const [loading,setLoading]=useState(false),[failure,setFailure]=useState('');
  const [way,setWay]=useState<ImportWay>('file');
  const [file,setFile]=useState<File|null>(null),[kind,setKind]=useState<FileKind|null>(null),[dragging,setDragging]=useState(false);
  function select(next:ImportWay){setWay(next);setFailure('');if(next!=='file'){setFile(null);setKind(null);}}
  function pick(next:File|undefined|null){
    setFailure('');
    if(!next){setFile(null);setKind(null);return;}
    // The extension decides here (the type a browser announces is not enough for the import routes).
    const detected=detectFileKind({name:next.name});
    if(!detected){setFile(null);setKind(null);setFailure('Ce format n’est pas pris en charge. Choisis un PDF, un document Word, une image JPEG ou PNG, ou un fichier audio ou vidéo.');return;}
    setFile(next);setKind(detected);
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(loading)return;
    const form=e.currentTarget, values=new FormData(form);
    setFailure('');
    const raw=values.get('text'),address=values.get('url');
    if(way==='web'){
      if(typeof address!=='string'||!/^https?:\/\/\S+$/i.test(address.trim())){setFailure('Saisis l’adresse complète de la page, commençant par http:// ou https://.');return;}
    }else if(way==='file'){
      if(!file||!kind){setFailure('Choisis ou glisse un fichier.');return;}
      if(!file.size){setFailure('Choisis un fichier non vide.');return;}
    }else if(typeof raw!=='string'||!raw.trim()){setFailure('Saisis ou colle un texte non vide.');return;}
    setLoading(true);
    try{
      const context=readContext(values.get('context'));
      const source=way==='web'?await importWebPage((address as string).trim(),context):way==='file'?await importDocument(file!,context,kind!):await importText(raw as string,readContext(values.get('title')),context);
      form.reset();setFile(null);setKind(null);
      await onImported(source,scope);
    }catch(error){setFailure(errorMessage(error));}
    finally{setLoading(false);}
  }
  return <section className="panel import-panel" aria-labelledby="import-titre">
    <div className="split"><div><p className="section-kicker">Nouveau document</p><h2 id="import-titre">Importer un document</h2></div><span className="file-icon"><Icon kind="upload"/></span></div>
    <form className="upload-form" onSubmit={submit} noValidate>
      <fieldset className="create-kinds import-ways" disabled={loading}><legend>Je veux importer</legend>
        {importWays.map(entry=><label key={entry.way} className={'choice'+(way===entry.way?' selected':'')}>
          <input type="radio" name="import-way" value={entry.way} checked={way===entry.way} onChange={()=>select(entry.way)}/>
          <entry.icon aria-hidden="true"/>{entry.label}
        </label>)}
      </fieldset>
      <div hidden={way!=='file'} className="import-file">
        <label className={'dropzone'+(dragging?' dragging':'')+(file?' filled':'')}
          onDragOver={event=>{event.preventDefault();if(!loading)setDragging(true);}}
          onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDragging(false);}}
          onDrop={event=>{event.preventDefault();setDragging(false);if(!loading)pick(event.dataTransfer.files[0]);}}>
          <FileUp aria-hidden="true"/>
          {file&&kind?<span><strong>{file.name}</strong><br/><small>{fileKindLabels[kind]} reconnu · clique pour en choisir un autre</small></span>
            :<span><strong>Glisse ton fichier ici</strong> ou clique pour le choisir<br/><small>PDF, Word, image, audio ou vidéo : le format est reconnu tout seul.</small></span>}
          <input className="sr-only" name="file" type="file" accept={acceptedFiles} aria-label="Fichier à importer" disabled={loading||way!=='file'}
            onChange={event=>{pick(event.currentTarget.files?.[0]);event.currentTarget.value='';}}/>
        </label>
        <small className="assist-note">Un ancien fichier .doc est converti par le module de préparation ; l’original reste téléchargeable. Une image : 8 Mio maximum, le texte visible est reconnu. L’audio et la vidéo sont transcrits avec leurs minutages.</small>
      </div>
      <div className="field" hidden={way!=='web'}><label htmlFor="web-url">Adresse de la page web</label>
        <input id="web-url" name="url" type="url" inputMode="url" placeholder="https://…" maxLength={2048} disabled={loading||way!=='web'} aria-describedby="web-help"/>
        <small id="web-help">Knowledge récupère le texte principal d’une page publique. L’adresse reste consultable.</small>
      </div>
      <div className="field" hidden={way!=='text'}><label htmlFor="text-title">Titre du texte</label>
        <input id="text-title" name="title" placeholder="Texte sans titre" maxLength={160} disabled={loading||way!=='text'}/>
      </div>
      <div className="field" hidden={way!=='text'}><label htmlFor="source-text">Texte à importer</label>
        <textarea id="source-text" name="text" rows={6} placeholder="Colle ou saisis ton texte…" disabled={loading||way!=='text'}/>
      </div>
      <div className="field"><label htmlFor="context">Contexte pédagogique</label>
        <input id="context" name="context" placeholder="Bibliothèque générale" defaultValue={scope} maxLength={contextLimit} disabled={loading}/>
        <small>Facultatif. La source sera classée dans ce contexte.</small>
      </div>
      <button className="primary" type="submit" disabled={loading}><Icon kind="upload"/>{loading?'Préparation en cours…':way==='web'?'Importer la page web':way==='text'?'Importer le texte':kind?importLabels[kind]:'Importer le fichier'}</button>
      {loading&&<p className="assist-note" role="status">{way==='web'?'L’adresse est envoyée au module de préparation, qui récupère la page.':way==='file'&&kind==='media'?'Le fichier est envoyé au module de préparation pour la transcription.':'Le document est envoyé au module de préparation.'}</p>}
      {failure&&<ErrorNotice>{failure}</ErrorNotice>}
    </form>
  </section>;
}

function cleanError(error:Source['error']){
  return (typeof error==='string'?error:error?.message)||'La préparation n’a pas abouti. Relance-la depuis l’original.';
}

function SourceDetail(){
  const {sourceId}=detailRoute.useParams();
  const {context,domainId,courseId,block,version}=detailRoute.useSearch();
  // Reset local preparation state when moving between sources, even if a request is still in flight.
  const citation=block&&version?{block,version}:undefined;
  return <DocumentReader key={JSON.stringify([sourceId,context,block,version])} id={sourceId} scope={context??''}
    portal={{domainId,courseId}} citation={citation}/>;
}
function DocumentReader({id,scope,portal,citation}:{id:string;scope:string;portal:Pick<SourceSearch,'domainId'|'courseId'>;citation?:SourceCitation}){
  const [doc,setDoc]=useState<Load<{source:Source;preparedVersion:string|null}>>({state:'loading'});
  const [reload,setReload]=useState(0),[preparing,setPreparing]=useState(false),[failure,setFailure]=useState('');
  const [outline,setOutline]=useState<'summary'|'consult'|'ignored'>('summary');
  const [outlineFocus,setOutlineFocus]=useState(0);
  const outlineHeading=useRef<HTMLHeadingElement>(null),detectButton=useRef<HTMLButtonElement>(null);
  const refreshList=useContext(refreshContext);
  const alive=useRef(false);
  const preparation=useRef<AbortController|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;preparation.current?.abort();};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setDoc({state:'loading'});
    const lookup=citation?readSourceForCitation(id,controller.signal):
      readSource(id,controller.signal).then(source=>({source,preparedVersion:null}));
    lookup.then(result=>{
      if(controller.signal.aborted)return;
      if(scope&&result.source.context!==scope){
        setDoc({state:'error',message:'Cette source ne fait pas partie du contexte affiché.'});
      }else setDoc({state:'ready',value:result});
    }).catch(error=>{if(!controller.signal.aborted)setDoc({state:'error',message:errorMessage(error)});});
    return ()=>controller.abort();
  },[id,scope,reload,citation?.version]);
  const loaded=doc.state==='ready';
  const citedBlock=loaded&&citation&&doc.value.preparedVersion===citation.version&&
    doc.value.source.prepared?.blocks?.filter(block=>block.blockId===citation.block).length===1?citation.block:undefined;
  useEffect(()=>{
    if(!loaded)return;
    const target=citedBlock?document.getElementById(blockTarget(citedBlock)):null;
    if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'center'});}
    else heading.current?.focus({preventScroll:true});
  },[loaded,citedBlock]);
  useEffect(()=>{if(outlineFocus)outlineHeading.current?.focus();},[outlineFocus]);
  async function retry(){
    if(preparing)return;
    setFailure('');
    setPreparing(true);
    const controller=new AbortController();
    preparation.current=controller;
    try{
      const next=await prepareSource(id,controller.signal);
      const result=citation?await readSourceForCitation(id,controller.signal):{source:next,preparedVersion:null};
      if(alive.current&&!controller.signal.aborted){
        if(scope&&result.source.context!==scope)setDoc({state:'error',message:'Cette source ne fait pas partie du contexte affiché.'});
        else setDoc({state:'ready',value:result});
      }
      refreshList();
    }catch(error){if(alive.current&&!controller.signal.aborted)setFailure(errorMessage(error));}
    finally{if(preparation.current===controller){preparation.current=null;if(alive.current)setPreparing(false);}}
  }
  async function detectOutline(force=false){
    if(doc.state!=='ready'||preparing)return;
    const needsPreparation=force||!doc.value.source.prepared;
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
    <h1>Document indisponible</h1><ErrorNotice retry={()=>setReload(value=>value+1)}>{doc.message}</ErrorNotice>
    <Link to="/sources" search={query(scope,portal)} className="text-button">Retour aux sources</Link>
  </section>;
  const source=doc.value.source;
  const isText=source.kind==='text';
  const isDocx=source.kind==='docx';
  const isImage=source.kind==='image';
  const isWeb=source.kind==='web';
  const isMedia=source.kind==='audio'||source.kind==='video';
  return <article className="panel reader" aria-labelledby="document-titre" aria-busy={preparing}>
    <div className="reader-header">
      <div className="reader-reader-label"><Icon kind="file"/><span>{isText?'Texte brut':isDocx?'Document Word':isImage?'Image ou schéma':isWeb?'Page web':source.kind==='audio'?'Audio':source.kind==='video'?'Vidéo':'Document PDF'}</span><Badge status={source.status}/></div>
      <h1 id="document-titre" ref={heading} tabIndex={-1}>{documentName(source)}</h1>
      {isWeb&&<p className="assist-note source-address">{source.filename}</p>}
      <p><ContextLabel value={source.context}/><span className="metadata-dot" aria-hidden="true">·</span><time dateTime={source.createdAt}>{formatDate(source.createdAt)}</time></p>
      <div className="reader-actions">
        {(source.status==='ready'||source.status==='partial')&&<Link to="/creer" search={{sourceId:source.id}} className="primary"><Icon kind="book"/>Créer un cours avec ce document</Link>}
        {isWeb?/^https?:\/\//i.test(source.filename)&&<a className="secondary" target="_blank" rel="noopener noreferrer" href={source.filename}>Ouvrir la page web d’origine <Icon kind="external"/></a>:
        <a className="secondary" target="_blank" rel="noopener noreferrer" href={sourceOriginal(source.id)}>{isText?'Consulter le texte original':isDocx?'Télécharger le document Word original':isImage?'Consulter l’image originale':source.kind==='audio'?'Consulter le fichier audio original':source.kind==='video'?'Consulter la vidéo originale':'Consulter le PDF original'} <Icon kind="external"/></a>}
        <button className="secondary" type="button" disabled={preparing} onClick={()=>void retry()}>{preparing?'Préparation en cours…':'Relancer la préparation'}</button>
        <button className="secondary" type="button" ref={detectButton} aria-controls="plan-source" disabled={preparing}
          onClick={()=>void detectOutline()}>Détecter les chapitres et sections</button>
      </div>
    </div>
    {preparing&&<Loading>Préparation du document en cours…</Loading>}
    {failure&&<ErrorNotice>{failure}</ErrorNotice>}
    {source.status==='error'&&<ErrorNotice>{cleanError(source.error)}</ErrorNotice>}
    {source.status==='partial'&&<div className="notice notice-warning" role="status">La préparation est partielle. Voici le contenu disponible.</div>}
    {source.status==='empty'&&ocrMissing(source)&&<div className="notice" role="status">{ocrMissingMessage}</div>}
    {source.status==='empty'&&!ocrMissing(source)&&<div className="notice" role="status">Aucun contenu extrait n’est disponible. {isText?'Le texte original reste consultable.':isDocx?'Le document Word original reste téléchargeable.':isImage?'L’image originale reste consultable.':isWeb?'L’adresse de la page reste consultable.':isMedia?'Le fichier original reste consultable.':'Le PDF original reste consultable.'}</div>}
    {isText&&<OriginalTextPanel id={source.id}/>}
    {isMedia&&<MediaPlayer id={source.id} video={source.kind==='video'} duration={source.prepared?.metadata?.durationSec}/>}
    {/* E16-US10: the reading and its table of contents come first; study tools follow. */}
    <div className={'reader-layout'+(source.prepared||outline!=='summary'?' has-outline':'')}>
    {source.prepared||outline!=='summary'?<section className="document-outline" id="plan-source" aria-labelledby="plan-titre">
      <h2 id="plan-titre" ref={outlineHeading} tabIndex={-1}>Structure détectée</h2>
      {outline==='ignored'?<><p className="assist-note">Structure mise de côté pour cette consultation. Le document et sa préparation sont conservés.</p>
        <button className="text-button" type="button" onClick={()=>void detectOutline()}>Revoir la structure</button></>:<>
        <p className="assist-note">Plan détecté dans le document. Aucun chapitre ni aucune section du cours n’est créé automatiquement.</p>
        {preparing&&outline==='consult'&&!source.prepared?<p role="status" className="assist-note">Détection de structure en cours…</p>
          :<DetectedOutline source={source}/>}
        {outline==='consult'&&<div className="reader-actions">
          <button className="secondary" type="button" disabled={preparing} onClick={()=>void detectOutline(true)}>Relancer la détection</button>
          <button className="text-button" type="button" disabled={preparing} onClick={ignoreOutline}>Ignorer la structure</button>
        </div>}
      </>}
    </section>:null}
    <div className="reader-main">
    {citation&&!citedBlock&&<p role="status" className="notice notice-warning">
      Ce passage ne peut plus être vérifié dans la version actuelle. La source et son original restent consultables.
    </p>}
    {source.prepared&&<PreparedSections id={source.id} prepared={source.prepared} citedBlock={citedBlock}/>}
    </div>
    </div>
    {(source.status==='ready'||source.status==='partial')&&<h2 className="reader-study-title">Étudier ce document</h2>}
    {!isText&&!isImage&&!isWeb&&!isMedia&&source.prepared&&(source.status==='ready'||source.status==='partial')&&<>
      <BookLinearReader key={source.id} sourceId={source.id} prepared={source.prepared} partial={source.status==='partial'}/>
      <BookStudyPlan sourceId={source.id} prepared={source.prepared} onBlock={blockId=>document.getElementById(blockTarget(blockId))?.focus()}/>
    </>}
    <SourceAttachmentsPanel source={source}/>
    {!preparing&&<SemanticPanels source={source}/>}
    {!source.prepared&&source.status==='ready'&&<div className="notice" role="status">Aucun résultat n’est enregistré pour cette source. Relance la préparation pour obtenir le contenu.</div>}
  </article>;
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
const clock=(value:number)=>{const total=Math.floor(value),h=Math.floor(total/3600),m=Math.floor(total/60)%60,s=String(total%60).padStart(2,'0');return h?h+':'+String(m).padStart(2,'0')+':'+s:m+':'+s;};
const validSecond=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const mediaPlayerId='lecteur-media';
/** E2-US11: the original audio or video, played in place so transcript segments can be replayed. */
function MediaPlayer({id,video,duration}:{id:string;video:boolean;duration?:number}){
  return <section className="media-original" aria-labelledby="media-titre">
    <h2 id="media-titre">{video?'Vidéo originale':'Audio original'}</h2>
    {validSecond(duration)&&<p className="assist-note">Durée : {clock(duration)}</p>}
    {video?<video id={mediaPlayerId} controls preload="metadata" src={sourceOriginal(id)}/>:<audio id={mediaPlayerId} controls preload="metadata" src={sourceOriginal(id)}/>}
  </section>;
}
function TimeReference({start,end}:{start:unknown;end:unknown}){
  if(!validSecond(start))return null;
  const span=clock(start)+(validSecond(end)&&end>start?' – '+clock(end):'');
  return <button type="button" className="reference" aria-label={'Écouter le passage de '+span} onClick={()=>{
    const player=document.getElementById(mediaPlayerId);
    if(!(player instanceof HTMLMediaElement))return;
    player.currentTime=start;void player.play().catch(()=>undefined);player.focus();
  }}>{span}</button>;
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
function blockTarget(id:string){return 'source-block-'+encodeURIComponent(id);}
function DetectedOutline({source}:{source:Source}){
  const entries=source.prepared?.tableOfContents;
  if(!entries?.length)return <p className="assist-note">Aucune structure n’a été trouvée dans ce document. Tu peux examiner l’original ou relancer la détection.</p>;
  const blocks=new Set(source.prepared?.blocks?.map(block=>block.blockId));
  function group(nodes:OutlineNode[]){
    return <ol className="outline">{nodes.map(({entry,order,children})=>{
      const type=kindLabels[entry.kind??''];
      return <li key={order}><div className="outline-entry">
        <span><strong>{entry.title||type||'Élément sans titre'}</strong>{entry.title&&type&&<small>{type}</small>}</span>
        {validPage(entry.sourceRef?.page)?<PageReference id={source.id} page={entry.sourceRef.page}/>
          :entry.blockId&&blocks.has(entry.blockId)?<button className="reference" type="button" onClick={()=>{
            const target=document.getElementById(blockTarget(entry.blockId!));
            target?.focus();
          }}>Consulter le passage</button>:null}
        <TimeReference start={entry.sourceRef?.startSec} end={entry.sourceRef?.endSec}/>
      </div>{children.length>0&&group(children)}</li>;
    })}</ol>;
  }
  return group(outlineHierarchy(entries));
}
function PreparedSections({id,prepared,citedBlock}:{id:string;prepared:PreparedDocument;citedBlock?:string}){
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
      <h2 id="limites-titre">Limites de la préparation</h2>
      <ul>{limits.map((limit,i)=><li key={limit.code+'-'+i}>
        <span>{limitLabels[limit.code]??(limit.message||'La préparation comporte une limite non détaillée.')}</span>
        <PageReference id={id} page={limit.sourceRef?.page}/><TimeReference start={limit.sourceRef?.startSec} end={limit.sourceRef?.endSec}/>
      </li>)}</ul>
    </section>}
    <section aria-labelledby="blocs-titre">
      <h2 id="blocs-titre">Passages et références</h2>
      {blocks?.length?<ol className="blocks">{blocks.map((block,i)=><li key={block.blockId||i} id={blockTarget(block.blockId)} tabIndex={-1}>
        <div><span className="block-index">{passageLabel(block.blockId,i+1)}</span>{block.blockId===citedBlock&&<strong>Passage cité</strong>}{block.kind&&kindLabels[block.kind]&&<small>{kindLabels[block.kind]}</small>}<PageReference id={id} page={block.sourceRef?.page}/><TimeReference start={block.sourceRef?.startSec} end={block.sourceRef?.endSec}/>
          {!validPage(block.sourceRef?.page)&&rangeIsUsable(block.fullTextRange)&&<button type="button" className="reference"
            onClick={()=>showPassage(block.fullTextRange!)}>Repérer le passage dans le texte extrait</button>}</div>
        {block.text?.trim()?<p>{block.text}</p>:<p className="assist-note">Aucun texte associé à ce passage.</p>}
      </li>)}</ol>:<p className="assist-note">Aucun passage n’a été trouvé.</p>}
    </section>
    <section aria-labelledby="texte-titre">
      <h2 id="texte-titre">Texte extrait</h2>
      {typeof prepared.metadata?.wordCount==='number'&&Number.isSafeInteger(prepared.metadata.wordCount)&&prepared.metadata.wordCount>=0
        &&<p className="assist-note">{prepared.metadata.wordCount.toLocaleString('fr-FR')} mots</p>}
      {text?.trim()?<div className="extracted" aria-label="Contenu du texte extrait" ref={textBox} tabIndex={-1}>{text}</div>
        :<p className="assist-note">Aucun texte n’a été renvoyé.</p>}
    </section>
  </div>;
}

const root=document.getElementById('root');
if(!root)throw new Error('Point de montage Knowledge introuvable.');
createRoot(root).render(<RouterProvider router={router}/>);
