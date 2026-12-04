import {domainRequest} from '../domains/domain-model';
import type {ReaderScope} from './model';

export type StudyTarget=ReaderScope&{kind:'course'|'chapter'|'section'|'notion';id:string;sectionId?:string};
export type NoteMode='reading'|'note';
export type StudyNote={id:string;target:StudyTarget;text:string;mode:NoteMode;revision:number;createdAt:string;updatedAt:string};
export const noteMaxLength=12000;
export const targetLabels={course:'Cours',chapter:'Chapitre',section:'Section',notion:'Notion'};

export function studyNotesPath(target:StudyTarget,noteId?:string){
  const query=new URLSearchParams({kind:target.kind,domainId:target.domainId,courseId:target.courseId,id:target.id});
  if(target.kind==='notion'&&target.sectionId)query.set('sectionId',target.sectionId);
  return '/api/study-notes'+(noteId?'/'+encodeURIComponent(noteId):'')+'?'+query;
}
export async function listStudyNotes(target:StudyTarget,signal:AbortSignal){
  return (await domainRequest<{notes:StudyNote[]}>(studyNotesPath(target),signal)).notes;
}
export async function createStudyNote(target:StudyTarget,text:string,mode:NoteMode,signal:AbortSignal){
  return (await domainRequest<{note:StudyNote}>(studyNotesPath(target),signal,'POST',{text,mode})).note;
}
export async function saveStudyNote(target:StudyTarget,before:StudyNote,text:string,signal:AbortSignal){
  return (await domainRequest<{note:StudyNote}>(studyNotesPath(target,before.id),signal,'PATCH',{text,expectedRevision:before.revision})).note;
}
