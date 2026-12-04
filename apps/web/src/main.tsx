import {createContext,useContext,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {createRootRoute,createRoute,createRouter,Link,Outlet,redirect,RouterProvider} from '@tanstack/react-router';
import {errorMessage,importPdf,listSources,prepareSource,readSource,sourceOriginal,type PreparedDocument,type Source,type SourceStatus} from './api';
import './style.css';

type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const statusLabel:Record<SourceStatus,string>={ready:'Prêt',partial:'Partiel',empty:'Vide',error:'Erreur'};
const limitLabels:Record<string,string>={
  SCANNED_DOCUMENT_DETECTED:'Le PDF semble numérisé ; aucun texte sélectionnable n’a été détecté.',
  OCR_PARTIAL:'La reconnaissance de texte n’a traité qu’une partie du document.',
  OCR_UNAVAILABLE:'La reconnaissance de texte n’est pas disponible.',
  UNREADABLE_ZONE:'Une zone n’a pas pu être lue.',
  UNSUPPORTED_FORMAT:'Une partie du fichier n’a pas été reconnue.',
};
const kindLabels:Record<string,string>={
  cover:'Couverture',title:'Titre',chapter_title:'Titre de chapitre',section_title:'Titre de section',
  chapter:'Chapitre',section:'Section',page:'Page',paragraph:'Paragraphe',list:'Liste',table:'Tableau',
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
function ContextLabel({value}:{value:string|null}){return <>{value||'Bibliothèque générale'}</>;}

function RootShell(){
  return <>
    <a className="skip" href="#contenu">Aller au contenu</a>
    <header className="appbar">
      <div className="appbar-inner">
        <Link to="/sources" search={query('')} className="brand"><span className="brand-icon"><Icon kind="book"/></span><span>Knowledge</span></Link>
        <span className="top-label">Espace d’apprentissage</span>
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
const router=createRouter({routeTree:rootRoute.addChildren([indexRoute,sourcesRoute.addChildren([libraryRoute,detailRoute])]),scrollRestoration:true});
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
      <p>Importe tes documents, retrouve le texte préparé et remonte jusqu’à la page d’origine.</p>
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
                <span className="source-list-text"><strong>{source.filename}</strong><small><ContextLabel value={source.context}/></small></span>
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
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(loading)return;
    const form=e.currentTarget, values=new FormData(form);
    const file=values.get('file');
    setFailure('');
    if(!(file instanceof File)||!file.size){setFailure('Choisis un fichier PDF non vide.');return;}
    if(!/\.pdf$/i.test(file.name)){setFailure('Choisis un fichier dont l’extension est .pdf.');return;}
    setLoading(true);
    try{
      const source=await importPdf(file,readContext(values.get('context')));
      form.reset();
      await onImported(source,scope);
    }catch(error){setFailure(errorMessage(error));}
    finally{setLoading(false);}
  }
  return <section className="panel import-panel" aria-labelledby="import-titre">
    <div className="split"><div><p className="section-kicker">Nouvelle source</p><h2 id="import-titre">Importer un document</h2></div><span className="file-icon"><Icon kind="upload"/></span></div>
    <form className="upload-form" onSubmit={submit}>
      <div className="field"><label htmlFor="file">Fichier PDF</label>
        <input id="file" name="file" type="file" accept=".pdf,application/pdf" required disabled={loading}/>
      </div>
      <div className="field"><label htmlFor="context">Contexte pédagogique</label>
        <input id="context" name="context" placeholder="Bibliothèque générale" defaultValue={scope} maxLength={contextLimit} disabled={loading}/>
        <small>Facultatif. Le PDF sera classé dans ce contexte.</small>
      </div>
      <button className="primary" type="submit" disabled={loading}><Icon kind="upload"/>{loading?'Préparation en cours…':'Importer le PDF'}</button>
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
    <p>Ouvre un PDF importé pour consulter le texte extrait, la structure détectée et les références aux pages.</p>
    <span className="hint"><Icon kind="file"/> L’original reste consultable après import.</span>
  </section>;
}

function cleanError(error:Source['error']){
  return (typeof error==='string'?error:error?.message)||'La préparation n’a pas abouti. Relance-la depuis le PDF original.';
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
  const refreshList=useContext(refreshContext);
  const alive=useRef(false);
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
  async function retry(){
    if(preparing)return;
    setFailure('');
    setPreparing(true);
    try{
      const result=await prepareSource(id);
      if(alive.current)setDoc({state:'ready',value:result});
      refreshList();
    }catch(error){if(alive.current)setFailure(errorMessage(error));}
    finally{if(alive.current)setPreparing(false);}
  }
  if(doc.state==='loading')return <section className="panel reader"><Loading>Chargement du document…</Loading></section>;
  if(doc.state==='error')return <section className="panel reader">
    <h2>Source indisponible</h2><ErrorNotice retry={()=>setReload(value=>value+1)}>{doc.message}</ErrorNotice>
    <Link to="/sources" search={query(scope)} className="text-button">Retour aux sources</Link>
  </section>;
  const source=doc.value;
  return <article className="panel reader" aria-labelledby="document-titre" aria-busy={preparing}>
    <div className="reader-header">
      <div className="reader-reader-label"><Icon kind="file"/><span>Document PDF</span><Badge status={source.status}/></div>
      <h2 id="document-titre" ref={heading} tabIndex={-1}>{source.filename}</h2>
      <p><ContextLabel value={source.context}/><span className="metadata-dot" aria-hidden="true">·</span><time dateTime={source.createdAt}>{formatDate(source.createdAt)}</time></p>
      <div className="reader-actions">
        <a className="primary" target="_blank" rel="noopener noreferrer" href={sourceOriginal(source.id)}>Consulter le PDF original <Icon kind="external"/></a>
        <button className="secondary" type="button" disabled={preparing} onClick={()=>void retry()}>{preparing?'Préparation en cours…':'Relancer la préparation'}</button>
      </div>
    </div>
    {preparing&&<Loading>Préparation du document en cours…</Loading>}
    {failure&&<ErrorNotice>{failure}</ErrorNotice>}
    {source.status==='error'&&<ErrorNotice>{cleanError(source.error)}</ErrorNotice>}
    {source.status==='partial'&&<div className="notice notice-warning" role="status">La préparation est partielle. Voici le contenu disponible.</div>}
    {source.status==='empty'&&<div className="notice" role="status">Aucun contenu extrait n’est disponible. Le PDF original reste consultable.</div>}
    {source.prepared&&<PreparedSections id={source.id} prepared={source.prepared}/>}
    {!source.prepared&&source.status==='ready'&&<div className="notice" role="status">Aucun résultat n’est enregistré pour cette source. Relance la préparation pour obtenir le contenu.</div>}
  </article>;
}

function validPage(page:unknown):page is number{
  return typeof page==='number'&&Number.isSafeInteger(page)&&page>0;
}
function PageReference({id,page}:{id:string;page:unknown}){
  return validPage(page)?<a className="reference" href={sourceOriginal(id,page)} target="_blank" rel="noopener noreferrer">Page {page}<Icon kind="external"/></a>:null;
}
function PreparedSections({id,prepared}:{id:string;prepared:PreparedDocument}){
  const {tableOfContents:table,fullText:text,blocks,processingLimits:limits}=prepared;
  return <div className="prepared">
    {!!limits?.length&&<section aria-labelledby="limites-titre" className="limits">
      <h3 id="limites-titre">Limites de la préparation</h3>
      <ul>{limits.map((limit,i)=><li key={limit.code+'-'+i}>
        <span>{limitLabels[limit.code]??(limit.message||'La préparation comporte une limite non détaillée.')}</span>
        <PageReference id={id} page={limit.sourceRef?.page}/>
      </li>)}</ul>
    </section>}
    <section aria-labelledby="plan-titre">
      <h3 id="plan-titre">Structure détectée</h3>
      {table?.length?<ol className="outline">{table.map((entry,i)=><li key={entry.blockId??i} data-level={entry.level===2?2:entry.level&&entry.level>2?3:1}>
        <span>{entry.title||kindLabels[entry.kind??'']||'Élément sans titre'}</span><PageReference id={id} page={entry.sourceRef?.page}/>
      </li>)}</ol>:<p className="assist-note">Aucune structure n’a été renvoyée.</p>}
    </section>
    <section aria-labelledby="texte-titre">
      <h3 id="texte-titre">Texte extrait</h3>
      {text?.trim()?<div className="extracted" aria-label="Contenu du texte extrait">{text}</div>
        :<p className="assist-note">Aucun texte n’a été renvoyé.</p>}
    </section>
    <section aria-labelledby="blocs-titre">
      <h3 id="blocs-titre">Blocs et références</h3>
      {blocks?.length?<ol className="blocks">{blocks.map((block,i)=><li key={block.blockId||i}>
        <div><code>{block.blockId}</code>{block.kind&&kindLabels[block.kind]&&<small>{kindLabels[block.kind]}</small>}<PageReference id={id} page={block.sourceRef?.page}/></div>
        {block.text?.trim()?<p>{block.text}</p>:<p className="assist-note">Aucun texte associé à ce bloc.</p>}
      </li>)}</ol>:<p className="assist-note">Aucun bloc n’a été renvoyé.</p>}
    </section>
  </div>;
}

const root=document.getElementById('root');
if(!root)throw new Error('Point de montage Knowledge introuvable.');
createRoot(root).render(<RouterProvider router={router}/>);
