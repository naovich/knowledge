export type DomainFields={name:string;description:string;goal:string};

export interface Domain extends DomainFields {
  id:string;
  revision:number;
  createdAt:string;
  updatedAt:string;
}

export type DomainChanges=Partial<DomainFields>;
export const maxDomainName=160;
export const maxDomainText=4000;
export const domainFields=['name','description','goal'] as const;
export type FieldName=typeof domainFields[number];

export function fieldsOf(domain:DomainFields):DomainFields {
  return {name:domain.name,description:domain.description,goal:domain.goal};
}

export function changedFields(original:DomainFields,current:DomainFields):DomainChanges {
  const change:DomainChanges={};
  for(const key of domainFields){
    const value=current[key].trim().normalize('NFC');
    if(value!==original[key])change[key]=value;
  }
  return change;
}

export function normalizedName(name:string):string {
  return name.trim().normalize('NFC').toLocaleLowerCase('fr');
}

export function domainNameError(name:string):string {
  const value=name.trim().normalize('NFC');
  if(!value)return 'Renseigne un nom pour le domaine.';
  return value.length>maxDomainName?'Le nom du domaine ne doit pas dépasser '+maxDomainName+' caractères.':'';
}

export function rebaseFields(original:DomainFields,mine:DomainFields,latest:DomainFields):DomainFields {
  return {...fieldsOf(latest),...changedFields(original,mine)};
}

export class DomainApiError extends Error {
  readonly code:string;
  constructor(code:string,message:string){
    super(message);
    this.name='DomainApiError';
    this.code=code;
  }
}

export async function domainRequest<T>(path:string,signal:AbortSignal,method='GET',body?:unknown):Promise<T>{
  const response=await fetch(path,{method,signal,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  if(!response.ok){
    let error:{code?:unknown;message?:unknown}|undefined;
    try{error=(await response.json())?.error;}catch{/* Server/proxy may return HTML. */}
    throw new DomainApiError(typeof error?.code==='string'?error.code:'REQUEST_FAILED',
      typeof error?.message==='string'?error.message:'Impossible de joindre la bibliothèque. Réessaie.');
  }
  return await response.json() as T;
}

export async function listDomains(signal:AbortSignal):Promise<Domain[]> {
  return (await domainRequest<{domains:Domain[]}>('/api/domains',signal)).domains;
}
export async function reorderDomains(expectedOrder:string[],orderedIds:string[],signal:AbortSignal) {
  return (await domainRequest<{domains:Domain[]}>('/api/domains/order',signal,'PATCH',{expectedOrder,orderedIds})).domains;
}
export async function createDomain(fields:DomainFields,confirm:boolean,signal:AbortSignal):Promise<Domain> {
  const name=fields.name.trim().normalize('NFC'),description=fields.description.trim().normalize('NFC'),goal=fields.goal.trim().normalize('NFC');
  return (await domainRequest<{domain:Domain}>('/api/domains',signal,'POST',{
    name,...(description?{description}:{}),...(goal?{goal}:{}),...(confirm?{confirmDuplicate:true}:{}),
  })).domain;
}
export async function saveDomain(id:string,change:DomainChanges,expectedRevision:number,signal:AbortSignal):Promise<Domain> {
  return (await domainRequest<{domain:Domain}>('/api/domains/'+encodeURIComponent(id),signal,'PATCH',{...change,expectedRevision})).domain;
}
