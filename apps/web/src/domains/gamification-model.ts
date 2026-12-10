import type {SoftStreak} from './streak-model';

/**
 * E14-US02 badges and E14-US03 daily quests, derived from real activity like the XP: nothing is stored, a badge is
 * earned as soon as its visible condition holds, and today's quests are counted in the learner's local time.
 */
export type RuleCounts={exercise:number;success:number;read:number;mastered:number;boss:number};
export type Badge={id:string;name:string;rule:string;value:number;target:number;earned:boolean};
export type Quest={id:string;label:string;value:number;target:number;done:boolean};
export type LastAction={at:string;kind:'answer'|'success'|'read';notionId?:string};

const badgeRules:Array<{id:string;name:string;rule:string;target:number;count:(counts:RuleCounts,streak:SoftStreak)=>number}>=[
  {id:'first-step',name:'Premier pas',rule:'Terminer un premier exercice de révision.',target:1,count:c=>c.exercise},
  {id:'diligent',name:'Assidu',rule:'Terminer 50 exercices de révision.',target:50,count:c=>c.exercise},
  {id:'sharp',name:'Tir précis',rule:'Donner 25 réponses justes ou rappels « Retenu ».',target:25,count:c=>c.success},
  {id:'reader',name:'Lecteur',rule:'Marquer 10 notions comme lues.',target:10,count:c=>c.read},
  {id:'master',name:'Maître des notions',rule:'Avoir 5 notions « maîtrisées » ou « avancées ».',target:5,count:c=>c.mastered},
  {id:'boss-slayer',name:'Tueur de boss',rule:'Vaincre le boss d’un chapitre.',target:1,count:c=>c.boss},
  {id:'boss-hunter',name:'Chasseur de boss',rule:'Vaincre le boss de 5 chapitres différents.',target:5,count:c=>c.boss},
  {id:'regular',name:'Régulier',rule:'Atteindre une série souple de 7 jours actifs.',target:7,count:(_c,s)=>s.best},
];

export function badges(counts:RuleCounts,streak:SoftStreak):Badge[]{
  return badgeRules.map(({count,...rule})=>{const value=count(counts,streak);return {...rule,value:Math.min(value,rule.target),earned:value>=rule.target};});
}

const sameLocalDay=(a:Date,b:Date)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();

/** Three simple quests for today, reset at local midnight. */
export function dailyQuests(actions:readonly LastAction[],now:Date=new Date()):Quest[]{
  const today=actions.filter(action=>{const at=new Date(action.at);return Number.isFinite(at.getTime())&&sameLocalDay(at,now);});
  const answers=today.filter(action=>action.kind!=='read').length,successes=today.filter(action=>action.kind==='success').length;
  // A notion marked, unmarked and marked again today counts once.
  const reads=new Set(today.filter(action=>action.kind==='read').map((action,index)=>action.notionId??'#'+index)).size;
  return [
    {id:'revise',label:'Termine 5 exercices de révision',target:5,value:answers},
    {id:'succeed',label:'Donne 3 réponses justes ou rappels « Retenu »',target:3,value:successes},
    {id:'read',label:'Marque une notion comme lue',target:1,value:reads},
  ].map(quest=>({...quest,value:Math.min(quest.value,quest.target),done:quest.value>=quest.target}));
}
