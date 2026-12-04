import {useEffect,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {TreeReviews} from './TreeReviews';
import {MovePreview} from './MovePreview';
import {ArchivePreview} from './ArchivePreview';
import {DomainApiError} from '../domains/domain-model';
import {emptyNode,getTree,nodeLabels,nodeScope,scopeQuery,type Scope,type TreeNode,type TreeResponse} from './tree-model';
import './library-tree.css';

const failure=(error:unknown)=>{
  const code=error instanceof DomainApiError?error.code:'';
  if(['DOMAIN_NOT_FOUND','COURSE_NOT_FOUND','TREE_NODE_NOT_FOUND'].includes(code))
    return 'Ce niveau n’est plus disponible dans cet arbre. Reviens à la bibliothèque.';
  if(code==='INVALID_LIBRARY_TREE_SCOPE')return 'Ce périmètre est invalide. Ouvre un niveau depuis l’arbre global.';
  return error instanceof Error?error.message:'Impossible de récupérer l’arbre de la bibliothèque.';
};

export function LibraryTreePage({scope}:{scope:Scope}){
  // Remount on a canonical scope change instead of briefly rendering the old tree.
  return <ScopedLibraryTree key={scopeQuery(scope)} scope={scope}/>;
}
function ScopedLibraryTree({scope}:{scope:Scope}){
  const heading=useRef<HTMLHeadingElement>(null);
  const [tree,setTree]=useState<TreeResponse|null>(null),[error,setError]=useState(''),[load,setLoad]=useState(0);
  const key=scopeQuery(scope);
  const contextual=Boolean(key);
  useEffect(()=>{
    const controller=new AbortController();
    setTree(null);setError('');
    void getTree(scope,controller.signal).then(result=>{
      if(!controller.signal.aborted)setTree(result);
    }).catch(cause=>{if(!controller.signal.aborted)setError(failure(cause));});
    return ()=>controller.abort();
  },[key,load]);
  const loaded=Boolean(tree||error);
  useEffect(()=>{if(loaded&&contextual)heading.current?.focus();},[loaded,contextual]);
  const root=contextual?tree?.roots[0]:undefined;
  const title=root?.name??(contextual?'Vue contextuelle':'Arbre de la bibliothèque');
  const children=root?.children??tree?.roots??[];
  const parent=tree?.parentScope;
  const resumed=root?.kind==='section'?root.children.find(node=>node.kind==='notion'&&node.id===scope.readNotion):undefined;
  return <section className="library-tree" aria-labelledby="titre-arbre">
    <header className="page-title">
      <p className="eyebrow"><span aria-hidden="true"/>{root?nodeLabels[root.kind]:contextual?'Contexte sélectionné':'Bibliothèque'}</p>
      <h1 id="titre-arbre" ref={heading} tabIndex={-1}>{title}</h1>
      <p>{contextual?'Affiche uniquement les éléments de ce niveau et ses descendants.':'Explore la hiérarchie des domaines jusqu’aux notions, dans l’ordre défini dans ta bibliothèque.'}</p>
    </header>
    <MovePreview/>
    {!contextual&&<ArchivePreview/>}
    <div className="panel tree-panel">
      <nav className="reader-actions tree-actions" aria-label="Navigation de l’arbre">
        {parent&&<Link className="secondary" to="/library-tree" search={parent}>Revenir au niveau parent</Link>}
        {contextual&&<Link className="text-button" to="/library-tree" search={{}}>Voir l’arbre global</Link>}
        {root?.courseId&&(resumed?
          <Link className="primary" to="/domains/$domainId/courses/$courseId/read"
            params={{domainId:root.domainId,courseId:root.courseId}}
            search={{section:root.id,notion:resumed.id,...(scope.readMode?{[scope.readMode]:true}:{})}}>
            Reprendre « {resumed.name} »
          </Link>:
          <Link className="secondary" to="/domains/$domainId/courses/$courseId/read"
            params={{domainId:root.domainId,courseId:root.courseId}}
            search={root.kind==='section'?{section:root.id}:root.kind==='course'?{}:{node:root.id}}>
            Lire depuis ce niveau
          </Link>)}
        <Link className="text-button" to="/domains">Gérer les domaines</Link>
        {tree&&<a className="text-button" href="#notions-a-revoir">Notions à revoir</a>}
      </nav>
      {error?<div className="notice notice-error"><p role="alert">{error}</p><button className="secondary" type="button" onClick={()=>setLoad(value=>value+1)}>Réessayer</button></div>
        :!tree?<p className="notice" role="status">Chargement de l’arbre…</p>
        :<>
          {tree.truncated&&<p className="notice notice-warning" role="status">L’affichage est limité à une partie de la bibliothèque. Ouvre un niveau pour explorer sa branche.</p>}
          {children.length>0?<ol className="tree-root" aria-label={contextual?'Éléments de ce niveau':'Domaines de la bibliothèque'}>
            {children.map(node=><TreeItem key={node.kind+':'+node.id} node={node}/>)}
          </ol>:root&&root.kind!=='notion'?<p className="notice">{emptyNode[root.kind]}</p>
            :contextual?<p className="notice">Aucun élément dans ce périmètre.</p>
            :<div className="notice tree-empty"><p>Ta bibliothèque est vide. Commence par créer un domaine.</p>
              <Link className="primary" to="/domains">Créer un domaine</Link></div>}
          <p className="assist-note">Cette vue présente l’organisation existante. Aucune maîtrise n’est calculée dans l’arbre.</p>
        </>}
    </div>
    {tree&&<TreeReviews tree={tree} scope={scope}/>}
  </section>;
}

function TreeItem({node}:{node:TreeNode}){
  const [open,setOpen]=useState(false);
  const hasChildren=node.children.length>0;
  const childList='tree-children-'+node.kind+'-'+node.id;
  const kind=nodeLabels[node.kind];
  const scoped=node.kind!=='notion';
  const emptyLabel=node.kind==='notion'?undefined:emptyNode[node.kind];
  return <li className="tree-item">
    <div className="tree-row">
      {hasChildren?<button className="tree-toggle" type="button" aria-expanded={open} aria-controls={childList}
        aria-label={(open?'Replier ':'Déplier ')+node.name} onClick={()=>setOpen(value=>!value)}>
        <span aria-hidden="true">{open?'▾':'▸'}</span>
      </button>:<span className="tree-spacer" aria-hidden="true"/>}
      <div className="tree-item-text">
        {scoped?<Link to="/library-tree" search={nodeScope(node)} aria-label={'Ouvrir '+node.name}>{node.name}</Link>
          :node.courseId&&node.sectionId?<Link aria-label={'Ouvrir '+node.name}
            to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={{
              domainId:node.domainId,courseId:node.courseId,sectionId:node.sectionId,notionId:node.id,
            }}>{node.name}</Link>:<span>{node.name}</span>}
        {node.kind==='notion'&&node.courseId&&node.sectionId&&
          <small><Link to="/domains/$domainId/courses/$courseId/read"
            params={{domainId:node.domainId,courseId:node.courseId}}
            search={{section:node.sectionId,notion:node.id}}>Lire « {node.name} »</Link></small>}
        {emptyLabel&&!hasChildren&&<small>{emptyLabel}</small>}
      </div>
      <span className="tree-kind">{kind}</span>
    </div>
    {hasChildren&&<ol id={childList} className="tree-children" aria-label={'Éléments de '+node.name} hidden={!open}>
      {open&&node.children.map(child=><TreeItem key={child.kind+':'+child.id} node={child}/>)}
    </ol>}
  </li>;
}
