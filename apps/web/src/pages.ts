import {lazy,type ComponentType} from 'react';

const loaders:(()=>Promise<unknown>)[]=[];
/** A page fetched the first time it is shown, so the first screen does not wait for all the others. */
function page<Props>(load:()=>Promise<ComponentType<Props>>){
  loaders.push(load);
  // A page that failed once stays failed until a reload: one more try first, for a passing cut.
  return lazy(async()=>({default:await load().catch(async()=>{
    await new Promise(next=>setTimeout(next,800));
    return load();
  })}));
}

export const DomainsPage=page(()=>import('./domains/DomainsPage').then(module=>module.DomainsPage));
export const CourseReaderPage=page(()=>import('./domains/CourseReaderPage').then(module=>module.CourseReaderPage));
export const LinkedNotionPage=page(()=>import('./domains/LinkedNotionPage').then(module=>module.LinkedNotionPage));
export const ProgressMap=page(()=>import('./domains/ProgressMap').then(module=>module.ProgressMap));
export const RevisionPage=page(()=>import('./RevisionPage').then(module=>module.RevisionPage));
export const LibraryPage=page(()=>import('./library/LibraryPage').then(module=>module.LibraryPage));
export const ProposalsPage=page(()=>import('./proposals/ProposalsPage').then(module=>module.ProposalsPage));
export const ProgressPage=page(()=>import('./progress/ProgressPage').then(module=>module.ProgressPage));
export const SettingsPage=page(()=>import('./pages/SettingsPage').then(module=>module.SettingsPage));
export const CreateCoursePage=page(()=>import('./create/CreateCoursePage').then(module=>module.CreateCoursePage));
export const BookLinearReader=page(()=>import('./BookLinearReader').then(module=>module.BookLinearReader));
export const BookStudyPlan=page(()=>import('./BookStudyPlan').then(module=>module.BookStudyPlan));
export const SourceAttachmentsPanel=page(()=>import('./SourceAttachments').then(module=>module.SourceAttachmentsPanel));
export const SemanticPanels=page(()=>import('./semantic/SemanticPanels').then(module=>module.SemanticPanels));

/** Once the first screen is up, fetch the rest quietly so moving between pages stays immediate. */
export function preloadPages(){
  setTimeout(()=>{for(const load of loaders)void load().catch(()=>{/* Tried again when the page opens. */});},1500);
}
