import {useEffect,useRef,useState} from 'react';
import {DomainApiError} from './domain-model';

type Row={id:string;name:string;revision:number};
type Draft={expected:string[];proposed:string[]};
type Labels={title:string;list:string;done:string};

export function acceptScopeOrder<T extends Row>(current:T[],ordered:T[]):T[]{
  const latest=new Map(current.map(row=>[row.id,row]));
  return ordered.map(row=>{
    const existing=latest.get(row.id);
    return existing&&existing.revision>row.revision?existing:row;
  });
}

export function useScopeOrder<T extends Row>(rows:T[],commit:(expected:string[],ordered:string[],signal:AbortSignal)=>Promise<T[]>,
    staleCode:string,onSaved:(rows:T[])=>void,onStale:()=>void,labels:Labels){
  const [draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const pending=useRef<AbortController|null>(null),returnFocus=useRef(false);
  const fieldset=useRef<HTMLFieldSetElement|null>(null);
  const isDraft=draft!==null;
  useEffect(()=>()=>{pending.current?.abort();},[]);
  useEffect(()=>{if(isDraft)fieldset.current?.focus();},[isDraft]);
  const names=new Map(rows.map(row=>[row.id,row.name]));
  const changed=draft?.proposed.some((id,i)=>id!==draft.expected[i])??false;
  function start(){
    const expected=rows.map(row=>row.id);
    setNotice('');setDraft({expected,proposed:expected});
  }
  function move(index:number,delta:-1|1){
    if(pending.current)return;
    const dest=index+delta;
    setDraft(current=>{
      if(!current||dest<0||dest>=current.proposed.length)return current;
      const proposed=[...current.proposed];
      [proposed[index],proposed[dest]]=[proposed[dest]!,proposed[index]!];
      return {...current,proposed};
    });
  }
  function dismiss(){
    returnFocus.current=true;setDraft(null);
  }
  function openerRef(button:HTMLButtonElement|null){
    if(button&&returnFocus.current){returnFocus.current=false;button.focus();}
  }
  async function save(){
    if(!draft||!changed||pending.current)return;
    const abort=new AbortController();pending.current=abort;setBusy(true);setNotice('');
    try{
      const latest=await commit(draft.expected,draft.proposed,abort.signal);
      if(!abort.signal.aborted){onSaved(latest);dismiss();setNotice(labels.done);}
    }catch(error){
      if(abort.signal.aborted)return;
      if(error instanceof DomainApiError&&error.code===staleCode){
        dismiss();
        setNotice('L’ordre a changé ailleurs. Reprends le réordonnancement à partir de la liste rechargée.');
        onStale();
      }else setNotice(error instanceof Error?error.message:'Impossible d’enregistrer cet ordre.');
    }finally{
      if(pending.current===abort){pending.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }
  const editor=draft?<fieldset tabIndex={-1} ref={fieldset}>
    <legend>{labels.title}</legend>
    <p>Les déplacements restent en brouillon jusqu’à la confirmation.</p>
    <ol aria-label={labels.list}>
      {draft.proposed.map((id,i)=>{
        const label=names.get(id)??'Élément';
        return <li key={id}><span>{label}</span>{' '}
          <button type="button" aria-label={'Monter '+label+' (position '+(i+1)+')'} aria-disabled={busy||i===0} onClick={()=>move(i,-1)}>Monter</button>{' '}
          <button type="button" aria-label={'Descendre '+label+' (position '+(i+1)+')'} aria-disabled={busy||i===draft.proposed.length-1} onClick={()=>move(i,1)}>Descendre</button>
        </li>;
      })}
    </ol>
    <div className="domains-actions">
      <button type="button" disabled={busy||!changed} onClick={()=>{void save();}}>
        {busy?'Enregistrement de l’ordre…':'Confirmer et enregistrer l’ordre'}
      </button>
      <button type="button" disabled={busy} onClick={()=>{dismiss();setNotice('');}}>Annuler le réordonnancement</button>
    </div>
  </fieldset>:rows.length>1&&rows.length<=500?<button type="button" ref={openerRef} onClick={start}>{labels.title}</button>:null;
  return {isDraft,editor,status:notice?<p role="status">{notice}</p>:null};
}
