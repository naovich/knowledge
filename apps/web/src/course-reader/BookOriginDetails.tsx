import {useId} from 'react';
import {sourceOriginal} from '../api';
import type {BookOrigin} from '../domains/notion-model';

export function BookOriginDetails({origin}:{origin:BookOrigin}){
  const id=useId();
  const page=typeof origin.page==='number'&&Number.isSafeInteger(origin.page)&&origin.page>0?origin.page:undefined;
  return <section aria-labelledby={id}>
    <h3 id={id}>Provenance du livre</h3>
    <p>{origin.label}</p>
    <p>Repère conservé au moment de la création, sans renvoi à un passage recalculé.</p>
    <a href={sourceOriginal(origin.sourceId,page)} target="_blank" rel="noopener noreferrer">
      {page?'Page '+page+' du PDF original':'Consulter le PDF original'}
    </a>
  </section>;
}
