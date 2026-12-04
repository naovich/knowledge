import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import type {TagContent} from './tag-model';

type Kind=TagContent['kind'];
const Context=createContext<{target:TagContent|null;open:(target:TagContent)=>void}|null>(null);
export function TagNavigationProvider({children}:{children:ReactNode}){
  const [target,setTarget]=useState<TagContent|null>(null);
  return <Context.Provider value={{target,open:next=>setTarget({...next})}}>{children}</Context.Provider>;
}
export const useTagNavigation=()=>useContext(Context);
export function TagTargetTitle({as:Element,kind,id,children}:{as:'h2'|'h4'|'strong';kind:Kind;id:string;children:ReactNode}){
  const ref=useRef<HTMLElement|null>(null);
  const target=useTagNavigation()?.target;
  useEffect(()=>{
    if(target?.id!==id||target.kind!==kind)return;
    let frame=0,attempt=0;
    function reveal(){
      if(ref.current?.getClientRects().length){
        ref.current.focus({preventScroll:true});
        ref.current.scrollIntoView({block:'center'});
      }else if(attempt++<60)frame=requestAnimationFrame(reveal);
    }
    frame=requestAnimationFrame(reveal);
    return ()=>cancelAnimationFrame(frame);
  },[target,kind,id]);
  return <Element ref={node=>{ref.current=node;}} tabIndex={-1}>{children}</Element>;
}
