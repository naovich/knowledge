import {useEffect,useState} from 'react';
import {domainRequest} from './domain-model';

/** Whether an optional AI feature answers `{enabled:true}` on its status path (e.g. /api/tutor, /api/chapter-boss). */
export function useFeatureEnabled(path:string){
  const [enabled,setEnabled]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{enabled:boolean}>(path,c.signal).then(value=>{if(!c.signal.aborted)setEnabled(value.enabled===true);}).catch(()=>{});
    return ()=>c.abort();
  },[path]);
  return enabled;
}
