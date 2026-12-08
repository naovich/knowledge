import {useEffect,useId,useRef,useState,type ChangeEvent} from 'react';
import {inspectAnswerPhoto} from './revision-photo';

type Preview={name:string;url:string};
export function RevisionAnswerPhoto({disabled=false}:{disabled?:boolean}){
  const id=useId(),sequence=useRef(0),url=useRef<string|null>(null),filePicker=useRef<HTMLInputElement>(null);
  const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  useEffect(()=>()=>{sequence.current++;if(url.current)URL.revokeObjectURL(url.current);},[]);

  function clear(){
    sequence.current++;setLoading(false);setError('');setPreview(null);
    if(url.current){URL.revokeObjectURL(url.current);url.current=null;}
  }
  async function choose(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file||disabled)return;
    const step=++sequence.current;
    setError('');setLoading(true);
    try{
      await inspectAnswerPhoto(file);
      if(step!==sequence.current)return;
      const next=URL.createObjectURL(file);
      if(url.current)URL.revokeObjectURL(url.current);
      url.current=next;setError('');setPreview({name:file.name,url:next});
    }catch(cause){if(step===sequence.current)setError(cause instanceof Error?cause.message:'Impossible de lire la photo.');}
    finally{if(step===sequence.current)setLoading(false);}
  }
  return <section className="revision-answer-photo" aria-labelledby={id+'title'} aria-busy={loading}>
    <h3 id={id+'title'}>Photo de ta copie</h3>
    <p id={id+'help'}>Aperçu local, sans envoi ni sauvegarde. Recopie ta réponse dans le champ texte. La photo n’est ni lue par une IA ni corrigée dans cette version.</p>
    <label htmlFor={id+'photo'}>Choisir une photo (JPEG ou PNG)</label>
    <input ref={filePicker} id={id+'photo'} aria-describedby={id+'help'} type="file" accept="image/jpeg,image/png" disabled={disabled} onChange={event=>void choose(event)}/>
    <label htmlFor={id+'camera'}>Prendre une photo</label>
    <input id={id+'camera'} aria-describedby={id+'help'} type="file" accept="image/jpeg,image/png" capture="environment" disabled={disabled} onChange={event=>void choose(event)}/>
    {loading&&<p role="status">Vérification de la photo…</p>}
    {error&&<p role="alert">{error}</p>}
    {preview&&<>
      <figure><img key={preview.url} src={preview.url} alt="Aperçu de la photo de ta copie" onError={()=>{
        if(url.current!==preview.url)return;
        URL.revokeObjectURL(preview.url);url.current=null;setPreview(null);
        setError('La photo ne peut pas être affichée. Choisis un autre fichier.');
      }}/><figcaption>{preview.name}</figcaption></figure>
      <button type="button" className="secondary" disabled={disabled} onClick={()=>{clear();filePicker.current?.focus();}}>Retirer la photo</button>
    </>}
    {preview&&<p>Vérifie les chiffres et les signes avant d’enregistrer le texte.</p>}
  </section>;
}
