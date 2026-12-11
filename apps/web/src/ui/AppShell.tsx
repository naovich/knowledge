import {Link,Outlet,useRouterState} from '@tanstack/react-router';
import {FileText,House,LibraryBig,Plus,Repeat2,Settings,Trophy,type LucideIcon} from 'lucide-react';
import {useEffect,type ReactNode} from 'react';
import {Logo} from './Sky';
import './shell.css';

type Section='home'|'library'|'revision'|'progress'|'create'|'sources'|'settings'|null;
/** Which menu entry a path belongs to, so the active entry is visible on every screen (E16-US02). */
export function sectionOf(path:string):Section{
  if(path==='/'||path==='/accueil')return 'home';
  if(path.startsWith('/creer'))return 'create';
  if(path.startsWith('/domains')||path.startsWith('/bibliotheque'))return 'library';
  if(path.startsWith('/revision'))return 'revision';
  if(path.startsWith('/progres')||path.startsWith('/carte')||path.startsWith('/espace'))return 'progress';
  if(path.startsWith('/sources'))return 'sources';
  if(path.startsWith('/reglages'))return 'settings';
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

function NavItem({to,icon:Icon,label,short,active}:{to:'/'|'/bibliotheque'|'/revision'|'/progres'|'/sources'|'/reglages';icon:LucideIcon;label:string;short?:string;active:boolean}){
  return <Link to={to} className="nav-item" aria-current={active?'page':undefined} aria-label={short&&short!==label?label:undefined}>
    <Icon aria-hidden="true"/><span className="nav-label">{short??label}</span></Link>;
}

export function AppShell({children}:{children?:ReactNode}){
  const path=useRouterState({select:state=>state.location.pathname});
  const current=sectionOf(path);
  return <div className="app">
    <a className="skip" href="#contenu">Aller au contenu</a>
    <aside className="sidebar" aria-label="Menu">
      <Link to="/" className="brand" aria-label="Knowledge, accueil"><Logo/><span>Knowledge</span></Link>
      <nav aria-label="Navigation principale" className="nav-main">
        <NavItem to="/" icon={House} label="Accueil" active={current==='home'}/>
        <NavItem to="/bibliotheque" icon={LibraryBig} label="Bibliothèque" active={current==='library'}/>
        <NavItem to="/revision" icon={Repeat2} label="Réviser" active={current==='revision'}/>
        <NavItem to="/progres" icon={Trophy} label="Progrès" active={current==='progress'}/>
      </nav>
      <Link to="/creer" className="primary create-course" aria-current={current==='create'?'page':undefined}><Plus aria-hidden="true"/>Créer un cours</Link>
      <nav aria-label="Autres pages" className="nav-secondary">
        <NavItem to="/sources" icon={FileText} label="Documents" active={current==='sources'}/>
        <NavItem to="/reglages" icon={Settings} label="Réglages" active={current==='settings'}/>
      </nav>
    </aside>
    <header className="mobile-top">
      <Link to="/" className="brand" aria-label="Knowledge, accueil"><Logo size={30}/><span>Knowledge</span></Link>
      <nav aria-label="Autres pages" className="mobile-tools">
        <Link to="/sources" className="icon-button ghost" aria-label="Documents" aria-current={current==='sources'?'page':undefined}><FileText aria-hidden="true"/></Link>
        <Link to="/reglages" className="icon-button ghost" aria-label="Réglages" aria-current={current==='settings'?'page':undefined}><Settings aria-hidden="true"/></Link>
      </nav>
    </header>
    <main id="contenu" tabIndex={-1} className="shell">{children??<Outlet/>}</main>
    <nav className="tabbar" aria-label="Navigation principale">
      <NavItem to="/" icon={House} label="Accueil" active={current==='home'}/>
      <NavItem to="/bibliotheque" icon={LibraryBig} label="Bibliothèque" short="Biblio" active={current==='library'}/>
      <Link to="/creer" className="tab-create" aria-label="Créer un cours" aria-current={current==='create'?'page':undefined}><Plus aria-hidden="true"/></Link>
      <NavItem to="/revision" icon={Repeat2} label="Réviser" active={current==='revision'}/>
      <NavItem to="/progres" icon={Trophy} label="Progrès" active={current==='progress'}/>
    </nav>
  </div>;
}
