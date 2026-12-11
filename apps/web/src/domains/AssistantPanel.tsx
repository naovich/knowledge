import {X} from 'lucide-react';
import {useEffect,useRef} from 'react';
import {NotionTutor} from './NotionTutor';
import type {NotionIdentity} from './notion-links-model';
import './study.css';

/**
 * E16-US07: the assistant beside the reading. A side panel on a wide screen, full screen on a smaller one.
 * The page behind stays mounted, so the reading position is kept. Closing only hides the panel: the conversation
 * survives until the learner leaves the notion, and focus returns to the button that opened it.
 */
export function AssistantPanel({identity,notionName,open,onClose,onNoteChanged}:{identity:NotionIdentity;notionName:string;open:boolean;onClose:()=>void;onNoteChanged?:()=>void}){
  const close=useRef<HTMLButtonElement>(null),opener=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(!open)return;
    opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    close.current?.focus();
    document.documentElement.classList.add('assistant-open');
    return ()=>{
      document.documentElement.classList.remove('assistant-open');
      const back=opener.current;
      if(back?.isConnected)back.focus({preventScroll:true});
    };
  },[open]);
  return <aside className="assistant-panel" hidden={!open} aria-label={'Assistant sur « '+notionName+' »'}
    onKeyDown={event=>{if(event.key==='Escape'&&!event.nativeEvent.isComposing&&!event.defaultPrevented){event.preventDefault();onClose();}}}>
    <div className="assistant-panel-head">
      <span><span className="eyebrow">Assistant</span><strong>{notionName}</strong></span>
      <button ref={close} type="button" className="ghost" onClick={onClose}><X aria-hidden="true"/>Fermer l’assistant</button>
    </div>
    <NotionTutor key={identity.notionId} identity={identity} notionName={notionName} onNoteChanged={onNoteChanged}/>
  </aside>;
}
