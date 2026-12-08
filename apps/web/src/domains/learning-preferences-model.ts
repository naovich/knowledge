import {domainRequest} from './domain-model';
import type {Course} from './course-model';

export type StartingLevel=Course['level'];
export const goalLabels={exam:'Préparer un examen',work:'Progresser au travail',project:'Réaliser un projet',
  culture:'Développer ma culture',maintenance:'Entretenir mes connaissances'} as const;
export type LearningGoal=keyof typeof goalLabels;
export const studyLabels={
  format:{adaptive:'Adaptatif',flashcard:'Flashcards',ordered_steps:'Mise en ordre',open_question:'Question ouverte',quiz_single_choice:'QCM'},
  pace:{short:'Courte · environ 5 min',regular:'Standard · environ 15 min',extended:'Approfondie · environ 30 min'},
  language:{fr:'Français',en:'Anglais',es:'Espagnol'},
  detail:{concise:'Concis',standard:'Standard',detailed:'Détaillé'},
  feedback:{step:'Après chaque exercice',end:'En fin de séance'},
} as const;
export type StudyField=keyof typeof studyLabels;
export type StudyValue<K extends StudyField> = keyof (typeof studyLabels)[K];
export type StudyPreferences={ [K in StudyField]?: StudyValue<K> };
export type StudyChange={ [K in StudyField]?: StudyValue<K>|null };
export type LearningPreferencesChange={startingLevel?:StartingLevel|null;goals?:LearningGoal[];study?:StudyChange};

export type LearningPreferences={startingLevel:StartingLevel|null;goals:LearningGoal[];study?:StudyPreferences;revision:number;updatedAt:string|null};
const path='/api/learning-preferences';
export async function readLearningPreferences(signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal)).preferences;
}
export async function saveLearningPreferences(change:LearningPreferencesChange,expectedRevision:number,signal:AbortSignal){
  return (await domainRequest<{preferences:LearningPreferences}>(path,signal,'PATCH',{...change,expectedRevision})).preferences;
}
