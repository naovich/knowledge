import {domainRequest} from '../domains/domain-model';

export const levelLabels={beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert'} as const;
export const goalLabels={exam:'Préparer un examen',work:'Progresser au travail',project:'Réaliser un projet',culture:'Élargir ma culture',maintenance:'Entretenir mes connaissances'} as const;
export const formatLabels={text:'Texte et lecture',audio:'Audio',video:'Vidéo',exercises:'Exercices'} as const;
export const paceLabels={flexible:'Flexible',gentle:'Progressif',regular:'Régulier',intensive:'Intensif'} as const;
export const languageLabels={fr:'Français',en:'Anglais',es:'Espagnol',de:'Allemand',ar:'Arabe',pt:'Portugais',it:'Italien'} as const;
export const detailLabels={concise:'Concis',balanced:'Équilibré',detailed:'Détaillé'} as const;
export const feedbackLabels={immediate:'Immédiat',summary:'À la fin d’une activité',on_request:'Sur demande'} as const;
type Level=keyof typeof levelLabels;
type Goal=keyof typeof goalLabels;
type Format=keyof typeof formatLabels;
export type WorkspaceFields={
  name:string;onboardingCompleted:boolean;
  startingLevel:Level|null;goals:Goal[];formats:Format[];
  pace:keyof typeof paceLabels;language:keyof typeof languageLabels;
  detail:keyof typeof detailLabels;feedback:keyof typeof feedbackLabels;
  initialDomainIds:string[];
};
export type Workspace=WorkspaceFields&{createdAt:string|null;updatedAt:string|null;revision:number};
export const settingKeys=['name','onboardingCompleted','startingLevel','goals','formats','pace','language','detail','feedback','initialDomainIds'] as const;
export const maxWorkspaceName=120;
export const maxInitialDomains=20;
export function workspaceFields(workspace:WorkspaceFields):WorkspaceFields{
  const {name,onboardingCompleted,startingLevel,goals,formats,pace,language,detail,feedback,initialDomainIds}=workspace;
  return {name,onboardingCompleted,startingLevel,goals,formats,pace,language,detail,feedback,initialDomainIds};
}
function normalizedName(value:string){return value.trim().normalize('NFC');}
export function workspaceNameError(value:string){
  const name=normalizedName(value);
  if(!name)return 'Renseigne un nom pour ton espace.';
  if(/[\r\n\t]/u.test(name))return 'Le nom doit tenir sur une seule ligne.';
  return name.length>maxWorkspaceName?'Le nom de l’espace dépasse la longueur maximale.':'';
}
export function workspaceChanges(baseline:WorkspaceFields,draft:WorkspaceFields):Partial<WorkspaceFields>{
  const candidate={...draft,name:normalizedName(draft.name)};
  const patch:Partial<WorkspaceFields>={};
  for(const key of settingKeys)if(JSON.stringify(candidate[key])!==JSON.stringify(baseline[key]))Object.assign(patch,{[key]:candidate[key]});
  return patch;
}
export async function readWorkspace(signal:AbortSignal){
  return (await domainRequest<{workspace:Workspace}>('/api/workspace',signal)).workspace;
}
export async function saveWorkspace(patch:Partial<WorkspaceFields>,expectedRevision:number,signal:AbortSignal){
  return (await domainRequest<{workspace:Workspace}>('/api/workspace',signal,'PATCH',{...patch,expectedRevision})).workspace;
}
export const goalPrompts:Record<Goal,string>={
  exam:'Regroupe les ressources du programme dans un domaine dédié et choisis un premier document à étudier.',
  work:'Commence par un domaine lié à ton activité et ajoute une référence que tu utilises vraiment.',
  project:'Crée un domaine pour ton projet et ajoute la première source utile à sa réalisation.',
  culture:'Choisis un sujet qui t’intéresse et importe une première source pour en explorer les idées.',
  maintenance:'Reviens à un domaine que tu connais et rassemble les éléments que tu souhaites revoir.',
};
