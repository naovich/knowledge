import {DomainApiError,domainRequest} from './domain-model';

const noteLimit=20_000;
export class NoteTooLongError extends Error {}

/**
 * Appends a titled block to the personal note at `notePath`, retrying once on a concurrent change.
 * Returns false when the note already ends with this text (nothing written).
 */
export async function appendToNote(notePath:string,title:string,content:string,signal:AbortSignal){
  for(let attempt=0;attempt<2;attempt++){
    const {note}=await domainRequest<{note:{text:string;revision:number}}>(notePath,signal);
    if(note.text.trimEnd().endsWith(content))return false;
    const text=(note.text.trim()?note.text.trimEnd()+'\n\n':'')+title+'\n'+content;
    if(text.length>noteLimit)throw new NoteTooLongError('La note personnelle dépasserait 20 000 caractères : copie plutôt le passage utile.');
    try{await domainRequest(notePath,signal,'PATCH',{text,expectedRevision:note.revision});return true;}
    catch(cause){if(!(cause instanceof DomainApiError&&cause.code==='LEARNING_NOTE_CHANGED')||attempt===1)throw cause;}
  }
  return false;
}
