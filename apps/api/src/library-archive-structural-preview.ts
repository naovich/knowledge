import type { ContentIdentity as Identity } from './canonical-identity.ts';
import { indexLibraryMoveSnapshot,type MoveNode } from './library-move-plan.ts';
import { observeMovePreviewNodes,type MovePreviewObservation } from './library-move-preview.ts';
import { ApiError } from './model.ts';

export const archivePreviewPath='/api/library-archive-preview';
const kinds=['domain','course','module','chapter','section','notion'] as const;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Crumb=Identity&{name:string};
type Item=Crumb&{path:Crumb[]};
type Result={status:'structural_preview';target:Item;descendants:Item[];counts:Record<Identity['kind'],number>};
export const invalidArchiveQuery=()=>new ApiError(400,'ARCHIVE_PREVIEW_INVALID_REQUEST','Choisis l’identifiant exact et le type de l’élément à examiner.');
export const unavailableArchivePreview=()=>new ApiError(503,'ARCHIVE_PREVIEW_UNAVAILABLE','Impossible de vérifier l’arbre complet. Aucun élément n’a été archivé.');
export const changedArchivePreview=()=>new ApiError(409,'ARCHIVE_PREVIEW_CHANGED','La bibliothèque a changé ou est en cours de modification. Recharge-la puis réessaie.');
export const limitedArchivePreview=()=>new ApiError(413,'ARCHIVE_PREVIEW_TREE_LIMIT','La bibliothèque dépasse la taille maximale de prévisualisation locale.');
export const busyArchivePreview=()=>new ApiError(503,'ARCHIVE_PREVIEW_BUSY','Une prévisualisation est déjà en cours. Réessaie dans un instant.');

export function archivePreviewTarget(url:string):Identity{
  const query=url.slice(archivePreviewPath.length);
  if(query.length>160)throw invalidArchiveQuery();
  const values=new URLSearchParams(query),pairs=[...values.entries()];
  const k=values.get('kind'),id=values.get('id');
  const kind=kinds.find(item=>k===item);
  if(pairs.length!==2||!kind||!id||!uuid.test(id))throw invalidArchiveQuery();
  return {kind,id};
}
const key=({kind,id}:Identity)=>kind+':'+id;
const crumb=({id,kind,name}:MoveNode):Crumb=>({id,kind,name});

/**
 * Read-only impact of an exact identity on the complete validated structure.
 * This intentionally knows nothing about linked metadata or archival effects.
 */
export function previewArchiveStructure(observation:MovePreviewObservation,target:Identity):Result{
  const snapshot=observeMovePreviewNodes(observation);
  if(snapshot.status==='rejected'){
    if(snapshot.code==='snapshot_changed')throw changedArchivePreview();
    if(snapshot.code==='snapshot_truncated'||snapshot.code==='snapshot_too_large')throw limitedArchivePreview();
    throw unavailableArchivePreview();
  }
  const catalog=indexLibraryMoveSnapshot({complete:true,nodes:snapshot.nodes});
  if(catalog.status==='rejected')throw unavailableArchivePreview();

  const {nodes,children}=catalog;
  const origin=nodes.get(key(target));
  if(!origin)throw new ApiError(404,'ARCHIVE_PREVIEW_TARGET_NOT_FOUND','Cet élément n’existe plus dans l’arbre actif.');
  const path:Crumb[]=[];
  for(let current:MoveNode|undefined=origin;current;current=current.parent?nodes.get(key(current.parent)):undefined)
    path.unshift(crumb(current));
  const descendants:Item[]=[];
  const counts={domain:0,course:0,module:0,chapter:0,section:0,notion:0};
  function descend(origin:MoveNode,ancestors:Crumb[]){
    for(const child of children.get(key(origin))??[]){
      const segment=crumb(child),path=[...ancestors,segment];
      descendants.push({...segment,path});counts[child.kind]++;
      descend(child,path);
    }
  }
  descend(origin,path);
  return {status:'structural_preview',target:{...crumb(origin),path},descendants,counts};
}
