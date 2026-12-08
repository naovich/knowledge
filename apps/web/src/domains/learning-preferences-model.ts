import {domainRequest} from './domain-model';
import type {Course} from './course-model';

export type StartingLevel=Course['level'];
export type LearningPreferences={startingLevel:StartingLevel|null;revision:number;updatedAt:string|null};
const path='/api/learning-preferences';
export async function readLearningPreferences(signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal)).preferences;
}
export async function saveStartingLevel(startingLevel:StartingLevel|null,expectedRevision:number,signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal,'PATCH',{startingLevel,expectedRevision})).preferences;
}
