import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest,DomainApiError} from '../domains/domain-model';

const endpoint='/api/data-export';
const includedLabels={
  workspace:'Espace personnel et préférences enregistrées',
  library:'Bibliothèque active : domaines, cours, structure et notions, avec la provenance de livre enregistrée',
  study_notes:'Notes personnelles',
  reading:'Historique des lectures explicitement consignées',
  critical_annotations:'Annotations critiques des notions actives',
  revisions:'Planning, séances, réponses personnelles et reports de révision des notions actives',
  book_study:'Sélection et progression de l’étude manuelle des livres',
  book_critical_annotations:'Notes critiques des livres, y compris les archives avec leur repère d’origine',
};
const excludedLabels={
  source_originals:'Fichiers sources d’origine',
  source_metadata:'Fiches et métadonnées des sources',
  relations:'Relations entre notions',
  scores:'Scores et évaluations',
  accounts:'Comptes en ligne',
  credentials:'Mots de passe, clés et jetons d’accès',
  generated_results:'Résultats générés',
};
type Scope={format:'json';ttlSeconds:number;maxBytes:number;included:(keyof typeof includedLabels)[];excluded:(keyof typeof excludedLabels)[]};
type Ready={status:'ready';createdAt:string;expiresAt:string;downloadPath:string};
type State={kind:'idle'|'pending'|'expired'}|{kind:'ready';file:Ready}|{kind:'error';text:string};
const expiryFormatter=new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short'});

function scopeIsUsable(value:Scope){
  return value?.format==='json'&&Number.isInteger(value.ttlSeconds)&&value.ttlSeconds>0
    &&Number.isInteger(value.maxBytes)&&value.maxBytes>0
    &&Array.isArray(value.included)&&value.included.every(key=>Object.hasOwn(includedLabels,key))
    &&Array.isArray(value.excluded)&&value.excluded.every(key=>Object.hasOwn(excludedLabels,key));
}
function safeReady(data:Ready){
  return data?.status==='ready'&&Number.isFinite(Date.parse(data.createdAt))
    &&Date.parse(data.expiresAt)>Date.parse(data.createdAt)
    &&typeof data.downloadPath==='string'&&/^\/api\/data-export\/download\/[A-Za-z0-9_-]+$/.test(data.downloadPath);
}
function preparationError(cause:unknown){
  switch(cause instanceof DomainApiError?cause.code:undefined){
    case 'DATA_EXPORT_BUSY':return 'Un export est déjà en cours. Attends un instant puis réessaie.';
    case 'DATA_EXPORT_TOO_LARGE':return 'Les données dépassent la taille maximale de cet export. Aucun fichier partiel n’a été généré.';
    case 'DATA_EXPORT_FAILED':return 'Certaines données locales n’ont pas pu être lues. Aucun fichier partiel n’a été généré.';
    default:return 'Impossible de préparer l’export. Réessaie.';
  }
}

export function WorkspaceExport(){
  const heading=useId();
  const [scope,setScope]=useState<Scope|null>(null),[scopeError,setScopeError]=useState(false),[reload,reloadScope]=useState(0);
  const [state,setState]=useState<State>({kind:'idle'});
  const [checking,setChecking]=useState(false),[downloadError,setDownloadError]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setScopeError(false);
    void domainRequest<Scope>(endpoint,controller.signal).then(result=>{
      if(!scopeIsUsable(result))throw new Error('Invalid export scope');
      if(!controller.signal.aborted)setScope(result);
    }).catch(()=>{if(!controller.signal.aborted)setScopeError(true);});
    return ()=>controller.abort();
  },[reload]);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(state.kind!=='ready')return;
    const remaining=Date.parse(state.file.expiresAt)-Date.now();
    const timer=setTimeout(()=>setState(current=>current===state?{kind:'expired'}:current),Math.max(remaining,0));
    return ()=>clearTimeout(timer);
  },[state]);

  async function prepare(){
    if(!scope||request.current)return;
    const controller=new AbortController();
    request.current=controller;setState({kind:'pending'});setDownloadError(false);
    try{
      const data=await domainRequest<Ready>(endpoint,controller.signal,'POST',{});
      if(!safeReady(data))throw new Error('Invalid export response');
      if(!controller.signal.aborted)setState(Date.parse(data.expiresAt)<=Date.now()?{kind:'expired'}:{kind:'ready',file:data});
    }catch(cause){if(!controller.signal.aborted)setState({kind:'error',text:preparationError(cause)});}
    finally{if(request.current===controller)request.current=null;}
  }
  async function download(file:Ready){
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;setChecking(true);setDownloadError(false);
    const expired=()=>setState(current=>current.kind==='ready'&&current.file===file?{kind:'expired'}:current);
    try{
      if(Date.now()>=Date.parse(file.expiresAt)){expired();return;}
      const response=await fetch(file.downloadPath,{method:'HEAD',signal:controller.signal,cache:'no-store',redirect:'error'});
      if(controller.signal.aborted)return;
      if(response.status===410||Date.now()>=Date.parse(file.expiresAt)){expired();return;}
      if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')
        ||!response.headers.get('content-disposition')?.startsWith('attachment'))throw new Error('Invalid download response');
      // Keep navigation and file handling with the browser. The click is the only
      // trigger; no file bytes are fetched when preparing or showing the link.
      const link=document.createElement('a');
      link.href=file.downloadPath;link.rel='noreferrer';link.download='';
      link.click();
    }catch{if(!controller.signal.aborted)setDownloadError(true);}
    finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted)setChecking(false);}
  }
  return <section className="panel workspace-panel workspace-export" aria-labelledby={heading}>
    <div><p className="section-kicker">Gestion des données</p><h2 id={heading}>Exporter mes données</h2></div>
    <p>Prépare un fichier JSON portable sur cet appareil. Rien n’est envoyé à un service externe.</p>
    {!scope&&!scopeError&&<p role="status">Chargement du périmètre d’export…</p>}
    {scopeError&&<div className="workspace-problem" role="alert">
      <p>Le périmètre d’export est indisponible. Aucun fichier n’a été préparé.</p>
      <button type="button" className="secondary" onClick={()=>reloadScope(v=>v+1)}>Réessayer</button>
    </div>}
    {scope&&<>
      <div><strong>Dans le fichier JSON</strong><ul>{scope.included.map(key=><li key={key}>{includedLabels[key]}</li>)}</ul></div>
      <div><strong>Non inclus dans ce pilote</strong><ul>{scope.excluded.map(key=><li key={key}>{excludedLabels[key]}</li>)}</ul></div>
      <p className="assist-note">Fichier limité à {new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(scope.maxBytes/1024/1024)} Mio. Le lien de téléchargement expire au bout de {scope.ttlSeconds/60} minutes. Garde le fichier téléchargé en lieu sûr : il peut contenir des données personnelles.</p>
      <button className="primary" type="button" disabled={state.kind==='pending'||checking} onClick={()=>void prepare()}>
        {state.kind==='ready'||state.kind==='expired'?'Préparer un nouvel export':state.kind==='error'?'Réessayer l’export':'Préparer mon export'}
      </button>
      {state.kind==='pending'&&<p role="status">Préparation de l’export local…</p>}
      {state.kind==='expired'&&<p role="status">Le lien d’export a expiré. Tu peux demander un nouvel export.</p>}
      {state.kind==='error'&&<p className="workspace-problem" role="alert">{state.text}</p>}
      {state.kind==='ready'&&<div className="workspace-export-status">
        <p role="status">Export prêt. Lien valable jusqu’au <time dateTime={state.file.expiresAt}>{expiryFormatter.format(new Date(state.file.expiresAt))}</time>.</p>
        {downloadError&&<p className="workspace-problem" role="alert">Téléchargement indisponible. Réessaie ou prépare un nouvel export.</p>}
        <button type="button" className="secondary" disabled={checking} onClick={()=>void download(state.file)}>
          {checking?'Vérification du lien…':'Télécharger le JSON'}
        </button>
      </div>}
    </>}
  </section>;
}
