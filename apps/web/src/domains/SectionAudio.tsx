import {useEffect,useRef,useState} from 'react';
import {type Notion} from './notion-model';

export function sectionAudioText(name:string,description:string,notions:Notion[]):string[]{
  const parts=[description,...notions.flatMap(n=>{
    const prose=[n.definition,n.explanation,n.example,n.caution,...n.blocks.flatMap(b=>b.kind==='list'?b.items:[b.text])]
      .filter(x=>x.trim());
    return prose.length?[n.title||n.name,...prose]:[];
  })].filter(x=>x.trim());
  if(!parts.length)return [];
  return [name,...parts].flatMap(part=>{
    const chunks:string[]=[];
    let chunk='';
    for(const word of part.trim().split(/\s+/u)){
      if(word.length>200){
        if(chunk){chunks.push(chunk);chunk='';}
        for(const symbol of word){
          if(chunk.length+symbol.length>200){chunks.push(chunk);chunk='';}
          chunk+=symbol;
        }
      }else if(chunk&&chunk.length+1+word.length>200){
        chunks.push(chunk);
        chunk=word;
      }else chunk=chunk?chunk+' '+word:word;
    }
    if(chunk)chunks.push(chunk);
    return chunks;
  });
}

export function SectionAudio({name,description,notions}:{name:string;description:string;notions:Notion[]}){
  const [mode,setMode]=useState<'ready'|'playing'|'paused'|'ended'|'error'>('ready');
  const [voice,setVoice]=useState<SpeechSynthesisVoice|null>(null);
  const own=useRef<SpeechSynthesisUtterance|null>(null);
  const generation=useRef(0);
  const engine=typeof window!=='undefined'&&typeof window.SpeechSynthesisUtterance==='function'?window.speechSynthesis:undefined;
  const hasContent=Boolean(description.trim()||notions.some(n=>[n.definition,n.explanation,n.example,n.caution].some(t=>t.trim())||
    n.blocks.some(b=>b.kind==='list'?b.items.some(t=>t.trim()):b.text.trim())));
  const selectedVoice=()=>engine?.getVoices().find(v=>v.localService&&/^fr(?:[-_]|$)/i.test(v.lang))??null;
  function cancelOwned(){
    generation.current++;
    if(own.current&&engine){own.current=null;engine.cancel();if(engine.paused)engine.resume();}
  }
  useEffect(()=>{
    if(!engine)return;
    const refresh=()=>{
      const nextVoice=selectedVoice();
      const sessionVoice=own.current?.voice;
      if(sessionVoice&&!engine.getVoices().some(v=>v.localService&&v.voiceURI===sessionVoice.voiceURI&&v.lang===sessionVoice.lang)){
        cancelOwned();setMode('ready');
      }
      setVoice(nextVoice);
    };
    const hide=()=>{if(own.current){cancelOwned();setMode('ready');}};
    refresh();engine.addEventListener('voiceschanged',refresh);window.addEventListener('pagehide',hide);
    return ()=>{engine.removeEventListener('voiceschanged',refresh);window.removeEventListener('pagehide',hide);cancelOwned();};
  },[engine]);

  function stop(){
    if(!own.current)return;
    cancelOwned();setMode('ready');
  }
  function toggle(){
    if(!engine||!hasContent)return;
    if(mode==='playing'){engine.pause();setMode('paused');return;}
    if(mode==='paused'){engine.resume();setMode('playing');return;}
    const currentVoice=selectedVoice();
    if(!currentVoice||engine.speaking||engine.pending||engine.paused){setMode('error');return;}
    const chunks=sectionAudioText(name,description,notions), run=++generation.current;
    function next(index:number){
      if(generation.current!==run||!engine||!currentVoice)return;
      if(index===chunks.length){own.current=null;setMode('ended');return;}
      try{
        const utterance=new SpeechSynthesisUtterance(chunks[index]!);
        utterance.lang=currentVoice.lang;utterance.voice=currentVoice;
        utterance.onend=()=>next(index+1);
        utterance.onerror=()=>{if(generation.current===run){own.current=null;setMode('error');}};
        own.current=utterance;engine.speak(utterance);
      }catch{own.current=null;setMode('error');}
    }
    setMode('playing');next(0);
  }
  return <section aria-label="Lecture audio de la section">
    {!hasContent?<p>Aucun texte pédagogique à écouter dans cette section.</p>:!voice?
      <p>Lecture audio indisponible : aucune voix française locale détectée.</p>:<>
      <div className="revision-actions">
        <button type="button" className="secondary" onClick={toggle}>{mode==='playing'?'Mettre en pause la lecture audio':mode==='paused'?'Reprendre la lecture audio':'Écouter cette section'}</button>
        {(mode==='paused'||mode==='playing')&&<button type="button" className="secondary" onClick={stop}>Arrêter la lecture audio</button>}
      </div>
      <p role="status">{mode==='error'?'Lecture audio indisponible. Réessaie après avoir arrêté les autres lectures.':mode==='ended'?'Lecture audio terminée.':'Lecture du texte de la section avec une voix locale du navigateur.'}</p>
    </>}
  </section>;
}
