import {domainRequest} from './domain-model';
import type {Course} from './course-model';

export type StartingLevel=Course['level'];
export const goalLabels={exam:'Préparer un examen',work:'Progresser au travail',project:'Réaliser un projet',
  culture:'Développer ma culture',maintenance:'Entretenir mes connaissances'} as const;
export type LearningGoal=keyof typeof goalLabels;
export type LearningPreferences={startingLevel:StartingLevel|null;goals:LearningGoal[];revision:number;updatedAt:string|null};
const path='/api/learning-preferences';
export async function readLearningPreferences(signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal)).preferences;
}
export async function saveLearningPreferences(change:{startingLevel?:StartingLevel|null;goals?:LearningGoal[]},expectedRevision:number,signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal,'PATCH',{...change,expectedRevision})).preferences;
}
