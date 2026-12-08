import {useId,useMemo,useRef,useState} from 'react';
import {sourceOriginal,type PreparedDocument} from './api';
import {linearParts} from './book-linear-model';

export function BookLinearReader({sourceId,prepared,partial}:{sourceId:string;prepared:PreparedDocument;partial:boolean}){
  const [opened,setOpened]=useState(false),[position,setPosition]=useState(0),title=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const parts=useMemo(()=>opened?linearParts(prepared):[],[opened,prepared]);
  const index=Math.min(position,Math.max(0,parts.length-1)),part=parts[index];
  function go(to:number){
    if(to<0||to>=parts.length)return;
    setPosition(to);
    requestAnimationFrame(()=>heading.current?.focus());
  }
  return <details className="document-outline book-linear" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary>Lire le livre dans l’ordre</summary>
    {opened&&<section aria-labelledby={title}>
      <h3 id={title} ref={heading} tabIndex={-1}>Lecture dans l’ordre</h3>
      <p>Texte préparé par S1, sans reproduire la mise en page originale. Avancer ici ne coche aucun passage étudié.</p>
      {partial&&<p>La préparation est partielle. L’original reste la référence pour les passages manquants.</p>}
      {part?<><p role="status">Partie {index+1} sur {parts.length}{part.blockId?' · bloc '+part.blockId:''}.</p>
        <div className="extracted" aria-label="Passage en cours de lecture">{part.text}</div>
        <nav className="reader-actions" aria-label="Naviguer dans la lecture">
          <button type="button" disabled={index===0} onClick={()=>go(index-1)}>Partie précédente</button>
          <button type="button" disabled={index===parts.length-1} onClick={()=>go(index+1)}>Partie suivante</button>
          {index>0&&<button type="button" onClick={()=>go(0)}>Revenir au début du livre</button>}
        </nav></>:<p>Aucun texte n’a été renvoyé. Tu peux consulter le document original.</p>}
      <a className="reference" href={sourceOriginal(sourceId,part?.page)} target="_blank" rel="noopener noreferrer">
        {part?.page?'Voir la page '+part.page+' de l’original':'Consulter l’original'}
      </a>
    </section>}
  </details>;
}
