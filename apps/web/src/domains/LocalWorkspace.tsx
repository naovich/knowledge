import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest} from './domain-model';

type Workspace={name:string;revision:number;createdAt:string};
type Result={workspace:Workspace|null;defaultName:string};
const path='/api/local-workspace';
const maxName=80;
function normalizeName(raw:string){
  if(/[\uD800-\uDFFF]/u.test(raw)||/[\u0000-\u001f\u007f\u2028\u2029]/u.test(raw))return '';
  const name=raw.trim().normalize('NFC');
  return name.length<=maxName?name:'';
}
const explain=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer ton espace local.';

export function LocalWorkspace(){
  const [data,setData]=useState<Result|null>(null),[draft,setDraft]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[attempt,reload]=useState(0),[needsRead,setNeedsRead]=useState(false);
  const active=useRef<AbortController|null>(null),[lastIntent,setLastIntent]=useState(0);
  const title=useId(),field=useId();
  useEffect(()=>{
    const request=new AbortController();
    setError('');setNotice('');
    void domainRequest<Result>(path,request.signal).then(result=>{
      if(!request.signal.aborted){
        setData(result);setNeedsRead(false);setDraft(result.workspace?.name??result.defaultName);
      }
    }).catch(error=>{if(!request.signal.aborted){setNeedsRead(true);setError(explain(error));}});
    return ()=>request.abort();
  },[attempt]);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);

  function save(raw:string){
    const name=normalizeName(raw);
    if(!name||!data||needsRead||active.current||data.workspace?.name===name)return;
    const c=new AbortController();active.current=c;setBusy(true);setNotice('');setError('');
    void domainRequest<Result>(path,c.signal,'PATCH',{name,expectedRevision:data.workspace?.revision??0}).then(result=>{
      if(c.signal.aborted||active.current!==c)return;
      setData(result);setDraft(result.workspace!.name);
      setNotice(data.workspace?'Nom enregistré.':'Espace personnel créé.');
    }).catch(error=>{
      if(!c.signal.aborted&&active.current===c){setError(explain(error));setNeedsRead(true);}
    }).finally(()=>{if(active.current===c){active.current=null;setBusy(false);}});
  }
  // Existing spaces save valid edits without a separate button. Initial creation is explicit.
  useEffect(()=>{
    if(!data?.workspace||needsRead||busy||!lastIntent)return;
    const timer=setTimeout(()=>save(draft),600);
    return ()=>clearTimeout(timer);
  },[draft,data,needsRead,busy,lastIntent]); // eslint-disable-line react-hooks/exhaustive-deps

  const name=normalizeName(draft);
  return <section className="domains-card learning-workspace" aria-labelledby={title}>
    <h2 id={title}>Espace personnel local</h2>
    <p>Retrouve tes cours et leurs sources dans la bibliothèque, tes notes dans le cours et tes révisions ici. Cet espace ne crée pas de compte et ne déplace aucun contenu.</p>
    {data?<form className="domains-form" onSubmit={event=>{event.preventDefault();save(draft);}}>
      {data.workspace?<p>Nom enregistré : <strong>{data.workspace.name}</strong></p>:<p>Aucun nom d’espace n’a été enregistré. Nom proposé : <strong>{data.defaultName}</strong>.</p>}
      <label htmlFor={field}>Nom de l’espace</label>
      <input id={field} maxLength={maxName} required value={draft} aria-invalid={!name}
        disabled={busy||needsRead} onChange={event=>{setDraft(event.currentTarget.value);setNotice('');setLastIntent(value=>value+1);}}/>
      {!name&&<p>Choisis un nom sur une ligne.</p>}
      {!data.workspace&&<button type="submit" disabled={!name||busy||needsRead}>Créer un espace personnel</button>}
      {busy&&<p role="status">Enregistrement…</p>}
      {notice&&<p role="status">{notice}</p>}
    </form>:!error?<p role="status">Chargement de l’espace…</p>:null}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>reload(value=>value+1)}>Relire les paramètres enregistrés</button></div>}
  </section>;
}
