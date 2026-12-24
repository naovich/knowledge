import {Link,Outlet,useRouterState} from '@tanstack/react-router';
import {FileText,House,Inbox,LibraryBig,Plus,Repeat2,Settings,Trophy,type LucideIcon} from 'lucide-react';
import {usePendingProposals} from '../proposals/proposals-api';
import {Suspense,useEffect,type ReactNode} from 'react';
import {Logo} from './Sky';
import {LoadingState} from './States';
import './shell.css';

type Section='home'|'library'|'revision'|'progress'|'create'|'sources'|'settings'|'proposals'|null;
/** Which menu entry a path belongs to, so the active entry is visible on every screen (E16-US02). */
export function sectionOf(path:string,tab?:unknown):Section{
  if(path==='/'||path==='/accueil')return 'home';
  if(path.startsWith('/bibliotheque')&&tab==='documents')return 'sources';
  if(path.startsWith('/creer'))return 'create';
  if(path.startsWith('/domains')||path.startsWith('/bibliotheque'))return 'library';
  if(path.startsWith('/revision'))return 'revision';
  if(path.startsWith('/progres')||path.startsWith('/carte'))return 'progress';
  if(path.startsWith('/sources'))return 'sources';
  if(path.startsWith('/reglages'))return 'settings';
  if(path.startsWith('/propositions'))return 'proposals';
  return null;
}
/** A full-screen activity (a revision session) hides the menu while it runs (E16-US08). The menu comes back as
 * soon as the component asking for it unmounts or stops asking, whatever the navigation. */
export function useFocusMode(on:boolean){
  useEffect(()=>{
    if(!on)return;
    document.documentElement.dataset.focus='1';
    return ()=>{delete document.documentElement.dataset.focus;};
  },[on]);
}

type NavTarget={to:'/'|'/revision'|'/progres'|'/reglages'|'/propositions'}|{to:'/bibliotheque';search:{tab:'documents'|undefined}};
function NavItem({icon:Icon,label,short,active,count,...target}:NavTarget&{icon:LucideIcon;label:string;/** The beginning of the label, when only it fits. */short?:string;active:boolean;count?:number|null}){
  // The documents tab lives under /bibliotheque: an explicit tab keeps « Bibliothèque » and « Documents » apart.
  return <Link {...target} activeOptions={{explicitUndefined:true}} className="nav-item" aria-current={active?'page':undefined}>
    <Icon aria-hidden="true"/><span className="nav-label">{short?<>{short}<span className="sr-only">{label.slice(short.length)}</span></>:label}</span>
    {!!count&&<span className="nav-count"><span aria-hidden="true">{count>99?'99+':count}</span><span className="sr-only">{', '+count+' en attente'}</span></span>}</Link>;
}

/** The browser tab takes the title of the page shown, once it is known. */
function usePageTitle(path:string){
  useEffect(()=>{
    const main=document.getElementById('contenu');
    if(!main)return;
    let frame=0;
    const update=()=>{
      frame=0;
      const title=path==='/'?'Accueil':main.querySelector('h1')?.textContent?.trim();
      const next=title?title+' · Knowledge':'Knowledge';
      if(document.title!==next)document.title=next;
    };
    const observer=new MutationObserver(()=>{frame||=requestAnimationFrame(update);});
    observer.observe(main,{childList:true,subtree:true,characterData:true});
    update();
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[path]);
}

export function AppShell({children}:{children?:ReactNode}){
  const path=useRouterState({select:state=>state.location.pathname});
  const tab=useRouterState({select:state=>(state.location.search as {tab?:unknown}).tab});
  const current=sectionOf(path,tab);
  usePageTitle(path);
  const pending=usePendingProposals();
  return <div className="app">
    <a className="skip" href="#contenu">Aller au contenu</a>
    <aside className="sidebar" aria-label="Menu">
      <Link to="/" className="brand" aria-label="Knowledge, accueil"><Logo/><span>Knowledge</span></Link>
      <nav aria-label="Navigation principale" className="nav-main">
        <NavItem to="/" icon={House} label="Accueil" active={current==='home'}/>
        <NavItem to="/bibliotheque" search={{tab:undefined}} icon={LibraryBig} label="Bibliothèque" active={current==='library'}/>
        <NavItem to="/revision" icon={Repeat2} label="Réviser" active={current==='revision'}/>
        <NavItem to="/progres" icon={Trophy} label="Progrès" active={current==='progress'}/>
      </nav>
      <Link to="/creer" className="primary create-course" aria-current={current==='create'?'page':undefined}><Plus aria-hidden="true"/>Créer un cours</Link>
      <nav aria-label="Autres pages" className="nav-secondary">
        <NavItem to="/propositions" icon={Inbox} label="Propositions" active={current==='proposals'} count={pending}/>
        <NavItem to="/bibliotheque" search={{tab:'documents'}} icon={FileText} label="Documents" active={current==='sources'}/>
        <NavItem to="/reglages" icon={Settings} label="Réglages" active={current==='settings'}/>
      </nav>
    </aside>
    <header className="mobile-top">
      <Link to="/" className="brand" aria-label="Knowledge, accueil"><Logo size={30}/><span>Knowledge</span></Link>
      <nav aria-label="Autres pages" className="mobile-tools">
        <Link to="/propositions" className="icon-button ghost nav-item-icon" aria-label={'Propositions'+(pending?' ('+pending+' en attente)':'')} aria-current={current==='proposals'?'page':undefined}>
          <Inbox aria-hidden="true"/>{!!pending&&<span className="nav-count" aria-hidden="true">{pending>99?'99+':pending}</span>}</Link>
        <Link to="/bibliotheque" search={{tab:'documents'}} activeOptions={{explicitUndefined:true}} className="icon-button ghost" aria-label="Documents" aria-current={current==='sources'?'page':undefined}><FileText aria-hidden="true"/></Link>
        <Link to="/reglages" className="icon-button ghost" aria-label="Réglages" aria-current={current==='settings'?'page':undefined}><Settings aria-hidden="true"/></Link>
      </nav>
    </header>
    <main id="contenu" tabIndex={-1} className="shell"><Suspense fallback={<LoadingState/>}>{children??<Outlet/>}</Suspense></main>
    <nav className="tabbar" aria-label="Navigation principale">
      <NavItem to="/" icon={House} label="Accueil" active={current==='home'}/>
      <NavItem to="/bibliotheque" search={{tab:undefined}} icon={LibraryBig} label="Bibliothèque" short="Biblio" active={current==='library'}/>
      <Link to="/creer" className="tab-create" aria-label="Créer un cours" aria-current={current==='create'?'page':undefined}><Plus aria-hidden="true"/></Link>
      <NavItem to="/revision" icon={Repeat2} label="Réviser" active={current==='revision'}/>
      <NavItem to="/progres" icon={Trophy} label="Progrès" active={current==='progress'}/>
    </nav>
  </div>;
}
