import {useEffect,useId,useRef,useState,type ChangeEvent} from 'react';
import {inspectAnswerPhoto} from './revision-photo';
import {readPhotoDraft,readVisualTranscriptionEnabled} from './revision-api';

type Preview={file:File;url:string};
type Scope={sessionId:string;exerciseId:string;revision:number};
export function RevisionAnswerPhoto({disabled=false,scope,answer,onUseVerifiedText}:{
  disabled?:boolean;scope:Scope;answer:string;onUseVerifiedText:(text:string)=>void;
}){
  const id=useId(),sequence=useRef(0),url=useRef<string|null>(null),filePicker=useRef<HTMLInputElement>(null);
  const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  const request=useRef<AbortController|null>(null),draftInput=useRef<HTMLTextAreaElement>(null);
  const [capable,setCapable]=useState(false),[reading,setReading]=useState(false),[draft,setDraft]=useState<{text:string;limited:boolean}|null>(null);
  const [checked,setChecked]=useState(false),[ocrError,setOcrError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{
    const c=new AbortController();
    void readVisualTranscriptionEnabled(c.signal).then(result=>{if(!c.signal.aborted)setCapable(result);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();sequence.current++;if(url.current)URL.revokeObjectURL(url.current);};
  },[]);
  useEffect(()=>{if(draft)draftInput.current?.focus();},[!!draft]);

  function resetOcr(){
    request.current?.abort();request.current=null;
    setReading(false);setDraft(null);setChecked(false);setOcrError('');setNotice('');
  }
  async function transcribe(){
    if(!capable||!preview||disabled||loading||request.current)return;
    const c=new AbortController();request.current=c;
    setReading(true);setDraft(null);setChecked(false);setOcrError('');setNotice('');
    try{
      const data=await readPhotoDraft(scope,preview.file,c.signal);
      if(!c.signal.aborted&&request.current===c)setDraft({text:data.text,limited:data.limited});
    }catch(cause){
      if(!c.signal.aborted&&request.current===c)setOcrError(cause instanceof Error?cause.message:'La reconnaissance a échoué.');
    }finally{if(request.current===c){request.current=null;setReading(false);}}
  }

  function clear(){
    resetOcr();sequence.current++;setLoading(false);setError('');setPreview(null);
    if(url.current){URL.revokeObjectURL(url.current);url.current=null;}
  }
  async function choose(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file||disabled)return;
    resetOcr();const step=++sequence.current;
    setError('');setLoading(true);
    try{
      await inspectAnswerPhoto(file);
      if(step!==sequence.current)return;
      const next=URL.createObjectURL(file);
      if(url.current)URL.revokeObjectURL(url.current);
      url.current=next;setError('');setPreview({file,url:next});
    }catch(cause){if(step===sequence.current)setError(cause instanceof Error?cause.message:'Impossible de lire la photo.');}
    finally{if(step===sequence.current)setLoading(false);}
  }
  return <section className="revision-answer-photo" aria-labelledby={id+'title'} aria-busy={loading||reading}>
    <h3 id={id+'title'}>Photo de ta copie</h3>
    <p id={id+'help'}>{capable?'L’aperçu reste ici. Si tu le demandes, la photo est transmise au service S1 local pour une transcription, sans correction ni note.':
      'Aperçu local, sans envoi ni sauvegarde. Recopie ta réponse dans le champ texte. La photo n’est ni lue par une IA ni corrigée dans cette version.'}</p>
    <label htmlFor={id+'photo'}>Choisir une photo (JPEG ou PNG)</label>
    <input ref={filePicker} id={id+'photo'} aria-describedby={id+'help'} type="file" accept="image/jpeg,image/png" disabled={disabled} onChange={event=>void choose(event)}/>
    <label htmlFor={id+'camera'}>Prendre une photo</label>
    <input id={id+'camera'} aria-describedby={id+'help'} type="file" accept="image/jpeg,image/png" capture="environment" disabled={disabled} onChange={event=>void choose(event)}/>
    {loading&&<p role="status">Vérification de la photo…</p>}
    {error&&<p role="alert">{error}</p>}
    {preview&&<>
      <figure><img key={preview.url} src={preview.url} alt="Aperçu de la photo de ta copie" onError={()=>{
        if(url.current!==preview.url)return;
        resetOcr();URL.revokeObjectURL(preview.url);url.current=null;setPreview(null);
        setError('La photo ne peut pas être affichée. Choisis un autre fichier.');
      }}/><figcaption>{preview.file.name}</figcaption></figure>
      <button type="button" className="secondary" disabled={disabled} onClick={()=>{clear();filePicker.current?.focus();}}>Retirer la photo</button>
    </>}
    {capable&&preview&&<button type="button" className="secondary" disabled={disabled||loading||reading}
      onClick={()=>void transcribe()}>Envoyer à S1 et transcrire localement</button>}
    {reading&&<div><p role="status">Reconnaissance locale en cours…</p>
      <button type="button" onClick={()=>{resetOcr();setNotice('Attente interrompue ; la photo peut déjà avoir été reçue localement.');}}>Arrêter d’attendre</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
    {ocrError&&<p role="alert">{ocrError}</p>}
    {draft&&<div className="revision-answer-photo">
      <label htmlFor={id+'ocr'}>Brouillon de transcription, à vérifier</label>
      <textarea id={id+'ocr'} ref={draftInput} rows={5} value={draft.text} maxLength={3000} disabled={disabled}
        onChange={event=>{setDraft({...draft,text:event.currentTarget.value});setChecked(false);}}/>
      <p>{draft.limited?'La reconnaissance signale une limite. ':''}Compare avec la copie, notamment la distinction entre +, − et =. Aucun texte n’est soumis automatiquement.</p>
      <label><input type="checkbox" checked={checked} disabled={disabled||!draft.text.trim()}
        onChange={event=>setChecked(event.currentTarget.checked)}/> J’ai vérifié le texte et les signes</label>
      {answer.trim()&&<p>Ton champ de réponse contient déjà du texte. C’est toi qui choisis si tu veux le remplacer.</p>}
      <button type="button" className="secondary" disabled={disabled||!checked||!draft.text.trim()} onClick={()=>{
        onUseVerifiedText(draft.text);setNotice('Texte copié dans ta réponse, pas encore envoyée.');setDraft(null);setChecked(false);
      }}>{answer.trim()?'Remplacer ma réponse par le texte vérifié':'Utiliser le texte vérifié'}</button>
    </div>}
    {preview&&<p>Vérifie les chiffres et les signes avant d’enregistrer le texte.</p>}
  </section>;
}
