import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError,domainRequest} from './domain-model';
import type {NotionIdentity} from './notion-links-model';

type Mode='free'|'simple'|'level'|'analogy'|'questions'|'socratic'|'diagnose';
type Level='beginner'|'intermediate'|'advanced'|'expert';
type Message={role:'user'|'assistant';content:string};
const modes:Array<{mode:Mode;label:string;prompt:string}>=[
  {mode:'simple',label:'Explication simple',prompt:'Explique-moi cette notion simplement.'},
  {mode:'analogy',label:'Analogies et exemples',prompt:'Donne-moi des analogies et des exemples concrets pour cette notion.'},
  {mode:'questions',label:'Questions de compréhension',prompt:'Pose-moi des questions pour vérifier que j’ai compris cette notion.'},
  {mode:'socratic',label:'Mode socratique',prompt:'Guide-moi pas à pas, par des questions, pour comprendre cette notion.'},
  {mode:'level',label:'Reformuler pour mon niveau',prompt:'Reformule cette notion pour mon niveau.'},
];
const levels:Array<[Level,string]>=[['beginner','Débutant'],['intermediate','Intermédiaire'],['advanced','Avancé'],['expert','Expert']];
const noteLimit=20_000;

/** Contextual AI tutor on the active notion. The conversation stays on this page; a reply can be added to the personal note. */
export function NotionTutor({identity,notionName,onNoteChanged}:{identity:NotionIdentity;notionName:string;onNoteChanged?:()=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [mode,setMode]=useState<Mode>('free'),[level,setLevel]=useState<Level|''>('');
  const [messages,setMessages]=useState<Message[]>([]),[draft,setDraft]=useState(''),[saved,setSaved]=useState<Set<number>>(new Set()),[adding,setAdding]=useState<number|null>(null);
  const base='/api/domains/'+encodeURIComponent(identity.domainId)+'/courses/'+encodeURIComponent(identity.courseId)+
    '/sections/'+encodeURIComponent(identity.sectionId)+'/notions/'+encodeURIComponent(identity.notionId);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{enabled:boolean}>('/api/tutor',c.signal).then(value=>{if(!c.signal.aborted)setEnabled(value.enabled===true);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  useEffect(()=>{request.current?.abort();setMessages([]);setSaved(new Set());setError('');},[base]);
  async function send(text:string,nextMode:Mode){
    const content=text.trim();
    if(!content||busy)return;
    // Only the last 19 messages plus the new one are sent: the server keeps no conversation.
    const history=[...messages,{role:'user' as const,content}];
    const sent=history.slice(-20);
    const payload=sent[0]?.role==='assistant'?sent.slice(1):sent;
    const c=new AbortController();request.current=c;
    setMessages(history);setDraft('');setMode(nextMode);setBusy(true);setError('');
    try{
      const answer=await domainRequest<{reply:string}>(base+'/tutor',c.signal,'POST',{mode:nextMode,...(level?{level}:{}),messages:payload});
      if(!c.signal.aborted)setMessages([...history,{role:'assistant',content:answer.reply}]);
    }catch(cause){
      if(!c.signal.aborted){setError(cause instanceof Error?cause.message:'L’assistant n’a pas pu répondre.');setMessages(messages);setDraft(content);}
    }finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  async function addToNote(index:number){
    const reply=messages[index];
    if(!reply||adding!==null)return;
    const path=base+'/learning-note',c=new AbortController();
    setError('');setAdding(index);
    try{
      for(let attempt=0;attempt<2;attempt++){
        const {note}=await domainRequest<{note:{text:string;revision:number}}>(path,c.signal);
        if(note.text.trimEnd().endsWith(reply.content)){setSaved(value=>new Set(value).add(index));onNoteChanged?.();return;}
        const text=(note.text.trim()?note.text.trimEnd()+'\n\n':'')+'Assistant IA ('+new Date().toLocaleDateString('fr-FR')+') :\n'+reply.content;
        if(text.length>noteLimit){setError('La note personnelle dépasserait 20 000 caractères : copie plutôt le passage utile.');return;}
        try{await domainRequest(path,c.signal,'PATCH',{text,expectedRevision:note.revision});setSaved(value=>new Set(value).add(index));onNoteChanged?.();return;}
        catch(cause){if(!(cause instanceof DomainApiError&&cause.code==='LEARNING_NOTE_CHANGED')||attempt===1)throw cause;}
      }
    }catch(cause){setError(cause instanceof Error?cause.message:'Impossible d’ajouter la réponse à ta note.');}
    finally{setAdding(null);}
  }
  if(!enabled)return null;
  return <section className="notion-tutor" aria-labelledby={id} aria-busy={busy}>
    <h2 id={id}>Assistant IA</h2>
    <p>Pose une question sur « {notionName} ». Le contenu enregistré de la notion et la conversation sont envoyés au modèle d’IA configuré sur ce serveur ; rien n’est conservé après avoir quitté la page.</p>
    <div className="notion-tutor-actions" role="group" aria-label="Demandes rapides">
      {modes.map(item=><button key={item.mode} type="button" className="secondary" disabled={busy} onClick={()=>void send(item.prompt,item.mode)}>{item.label}</button>)}
    </div>
    <label>Niveau des réponses{' '}
      <select value={level} disabled={busy} onChange={event=>setLevel(event.currentTarget.value as Level|'')}>
        <option value="">Niveau du cours</option>
        {levels.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {messages.length>0&&<ol className="notion-tutor-messages" aria-live="polite">
      {messages.map((message,index)=><li key={index} className={message.role==='user'?'tutor-user':'tutor-assistant'}>
        <strong>{message.role==='user'?'Toi':'Assistant'}</strong>
        <p>{message.content}</p>
        {message.role==='assistant'&&(saved.has(index)?<p role="status">Ajouté à ta note personnelle.</p>
          :<button type="button" className="secondary" disabled={busy||adding!==null} onClick={()=>void addToNote(index)}>{adding===index?'Ajout en cours…':'Ajouter à ma note'}</button>)}
      </li>)}
    </ol>}
    {messages.some(message=>message.role==='user')&&<div className="notion-tutor-actions">
      <button type="button" className="secondary" disabled={busy} onClick={()=>void send('Quelles incompréhensions vois-tu dans mes réponses, et que me conseilles-tu ensuite ?','diagnose')}>Mes incompréhensions et la suite</button>
      {mode==='diagnose'&&messages[messages.length-1]?.role==='assistant'&&<Link className="secondary" to="/revision" search={{courseId:identity.courseId,notionId:identity.notionId}}>Me tester sur cette notion</Link>}
    </div>}
    {busy&&<p role="status">L’assistant rédige sa réponse…</p>}
    {error&&<p role="alert">{error}</p>}
    <form onSubmit={event=>{event.preventDefault();void send(draft,mode==='level'||mode==='diagnose'?'free':mode);}}>
      <label htmlFor={id+'-message'}>Ta question ou ta réponse</label>
      <textarea id={id+'-message'} rows={3} maxLength={4000} value={draft} disabled={busy} onChange={event=>setDraft(event.currentTarget.value)}/>
      <button type="submit" className="primary" disabled={busy||!draft.trim()}>Envoyer</button>
      {messages.length>0&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setMessages([]);setSaved(new Set());setMode('free');}}>Nouvelle conversation</button>}
    </form>
  </section>;
}
