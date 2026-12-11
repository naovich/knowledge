import {Link} from '@tanstack/react-router';
import {Check,Pencil,X} from 'lucide-react';
import {useId,useState} from 'react';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import {AdditionBody,type Addition} from '../domains/Enrichments';
import {AnnotationCard,type CriticalAnnotation} from '../domains/CriticalAnnotations';
import {EmptyState,ErrorState,LoadingState} from '../ui/States';
import {plural,useLoad} from '../ui/data';
import {announceProposalsChanged,loadProposals} from './proposals-api';
import {proposalBook,proposalCourse,proposalPlace,proposalSource,type Names,type Proposal} from './proposals-model';
import './proposals.css';

const message=(error:unknown)=>error instanceof Error&&error.message?error.message:'Cette décision n’a pas pu être enregistrée. Réessaie.';

/** E16-US11: every AI proposal in one list; accept, edit or ignore without leaving it. */
export function ProposalsPage(){
  const [list,reload]=useLoad(loadProposals);
  const [done,setDone]=useState<Record<string,string>>({});
  const head=<div className="proposals-head"><h1>Propositions</h1>
    <p className="muted">Les compléments et les remarques de l’IA sur tes cours. Rien n’entre dans un cours sans ton accord.</p></div>;
  if(list.state==='loading')return <div className="page proposals">{head}<LoadingState>Chargement des propositions…</LoadingState></div>;
  if(list.state==='error')return <div className="page proposals">{head}<ErrorState retry={reload}>{list.message}</ErrorState></div>;
  const {items,names}=list.value;
  const waiting=items.filter(item=>!done[item.id]);
  const simulated=items.some(item=>item.item.mode==='mock');
  return <div className="page proposals">
    {head}
    <p className="proposals-count" role="status">{waiting.length?plural(waiting.length,'proposition en attente','propositions en attente'):'Tout est traité.'}</p>
    {simulated&&<p className="notice proposals-simulated" role="note"><strong>Résultats simulés.</strong> Certaines propositions viennent du mode démonstration, sans recherche réelle : elles sont marquées « Simulé ».</p>}
    {!items.length&&<EmptyState illustration="telescope" title="Aucune proposition à traiter"
      action={<Link to="/bibliotheque" className="secondary">Ouvrir la bibliothèque</Link>}>
      Lance une recherche de compléments depuis la page d’un cours : ses résultats arriveront ici.
    </EmptyState>}
    <ul className="proposals-list">
      {items.map(proposal=><li key={proposal.id}>
        {done[proposal.id]?<p className="proposal-done" role="status"><Check aria-hidden="true"/>{done[proposal.id]}</p>
          :<ProposalCard proposal={proposal} names={names} onStale={()=>{setDone({});reload();}} onDone={text=>{setDone(current=>({...current,[proposal.id]:text}));announceProposalsChanged();}}/>}
      </li>)}
    </ul>
  </div>;
}

function ProposalCard({proposal,names,onDone,onStale}:{proposal:Proposal;names:Names;onDone:(text:string)=>void;onStale:()=>void}){
  const id=useId();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[editing,setEditing]=useState<{title:string;content:string}|null>(null);
  const course=proposalCourse(proposal),book=proposalBook(proposal),source=proposalSource(proposal);
  async function act(work:(signal:AbortSignal)=>Promise<unknown>,text:string){
    if(busy)return;
    setBusy(true);setError('');
    try{await work(new AbortController().signal);onDone(text);}
    catch(cause){
      // Changed or removed elsewhere meanwhile: read the list again rather than retrying a stale version.
      if(cause instanceof DomainApiError&&['STALE_ADDITION','STALE_ANNOTATION','ADDITION_NOT_FOUND','ANNOTATION_NOT_FOUND','ADDITION_INTEGRATED','ADDITION_LOCKED'].includes(cause.code)){announceProposalsChanged();onStale();return;}
      setError(message(cause));setBusy(false);
    }
  }
  const patchAddition=(item:Addition,change:Record<string,unknown>)=>(signal:AbortSignal)=>
    domainRequest('/api/enrichments/'+encodeURIComponent(item.id),signal,'PATCH',{expectedRevision:item.revision,...change});
  const patchAnnotation=(item:CriticalAnnotation,status:string)=>(signal:AbortSignal)=>
    domainRequest('/api/critical-annotations/'+encodeURIComponent(item.id),signal,'PATCH',{status,expectedRevision:item.revision});
  const label=proposal.kind==='enrichment'?'Complément':'Remarque critique';
  return <article className="card proposal" aria-labelledby={id} aria-busy={busy}>
    <header className="proposal-meta">
      <span className="pill">{label}</span>
      {proposal.item.mode==='mock'&&<span className="pill proposal-mock">Simulé</span>}
      <span className="muted">{proposalPlace(proposal,names)}{source?' · source : '+source:''}</span>
    </header>
    <h2 id={id} className="proposal-title">{proposal.item.title}</h2>
    <p className="proposal-reason"><strong>Pourquoi :</strong> {proposal.item.reason}</p>
    <details className="proposal-more"><summary>Voir le détail et les sources</summary>
      {proposal.kind==='enrichment'?<AdditionBody addition={proposal.item}/>:<AnnotationCard annotation={proposal.item}/>}
    </details>
    {editing&&proposal.kind==='enrichment'?<form className="proposal-edit" onSubmit={event=>{event.preventDefault();
      void act(patchAddition(proposal.item,{title:editing.title.trim(),content:editing.content.trim()}),'Modifiée et gardée. Intègre-la depuis le cours quand tu veux.');}}>
      <label htmlFor={id+'t'}>Titre</label>
      <input id={id+'t'} value={editing.title} maxLength={200} onChange={event=>setEditing({...editing,title:event.currentTarget.value})}/>
      <label htmlFor={id+'c'}>Texte</label>
      <textarea id={id+'c'} rows={5} maxLength={3000} value={editing.content} onChange={event=>setEditing({...editing,content:event.currentTarget.value})}/>
      <div className="row wrap">
        <button type="submit" className="primary" disabled={busy||!editing.title.trim()||!editing.content.trim()}>Enregistrer la modification</button>
        <button type="button" className="ghost" onClick={()=>setEditing(null)}>Annuler</button>
      </div>
    </form>:<div className="proposal-actions row wrap">
      <button type="button" className="primary" disabled={busy} onClick={()=>void act(proposal.kind==='enrichment'
        ?patchAddition(proposal.item,{status:'validated'}):patchAnnotation(proposal.item,'validated'),
        proposal.kind==='enrichment'?'Acceptée. Intègre-la dans une notion depuis le cours.':'Acceptée : la remarque s’affiche dans la lecture.')}>
        <Check aria-hidden="true"/>Accepter</button>
      {proposal.kind==='enrichment'&&<button type="button" className="secondary" disabled={busy} onClick={()=>setEditing({title:proposal.item.title,content:proposal.item.content})}>
        <Pencil aria-hidden="true"/>Modifier</button>}
      <button type="button" className="ghost" disabled={busy} onClick={()=>void act(proposal.kind==='enrichment'
        ?patchAddition(proposal.item,{status:'rejected'}):patchAnnotation(proposal.item,'ignored'),'Ignorée.')}>
        <X aria-hidden="true"/>Ignorer</button>
      {course&&<Link className="proposal-open" to="/domains/$domainId/courses/$courseId" params={course} search={{}}>Ouvrir le cours</Link>}
      {book&&<Link className="proposal-open" to="/sources/$sourceId" params={{sourceId:book}} search={{}}>Ouvrir le livre</Link>}
    </div>}
    {error&&<p className="state state-error" role="alert">{error}</p>}
  </article>;
}

