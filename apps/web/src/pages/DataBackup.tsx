import {Download} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';

type State={kind:'idle'}|{kind:'busy'}|{kind:'done'}|{kind:'error';message:string};
const failed='La sauvegarde n’a pas pu être préparée. Réessaie.';

/** E15-US5: everything Knowledge keeps, in one file. */
export function DataBackup({titleId}:{titleId:string}){
  const [state,setState]=useState<State>({kind:'idle'});
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function download(){
    if(active.current)return;
    const request=new AbortController();
    active.current=request;setState({kind:'busy'});
    try{
      const response=await fetch('/api/backup',{signal:request.signal});
      if(!response.ok){
        const body=await response.json().catch(()=>null) as {error?:{message?:unknown}}|null;
        throw new Error(typeof body?.error?.message==='string'?body.error.message:failed);
      }
      const name=/filename="([^"]+)"/u.exec(response.headers.get('content-disposition')??'')?.[1]??'knowledge-sauvegarde.tar.gz';
      const address=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=address;link.download=name;link.click();
      setTimeout(()=>URL.revokeObjectURL(address),60_000);
      setState({kind:'done'});
    }catch(error){
      // A network failure has a technical message in English: only what the API wrote is shown.
      if(!request.signal.aborted)setState({kind:'error',message:error instanceof Error&&!(error instanceof TypeError)?error.message:failed});
    }finally{active.current=null;}
  }
  return <>
    <h2 id={titleId}>Sauvegarde</h2>
    <p>Un seul fichier avec tes cours, tes notes, tes documents et tes révisions. Garde-le ailleurs que sur cet ordinateur. Il n’est pas chiffré.</p>
    <button type="button" className="secondary" style={{justifySelf:'start'}} disabled={state.kind==='busy'} onClick={()=>void download()}>
      <Download aria-hidden="true"/>{state.kind==='busy'?'Préparation…':'Télécharger une sauvegarde'}</button>
    <p role="status">{state.kind==='done'?'Sauvegarde téléchargée. Le README explique comment la restaurer.':''}</p>
    {state.kind==='error'&&<p role="alert">{state.message}</p>}
  </>;
}
