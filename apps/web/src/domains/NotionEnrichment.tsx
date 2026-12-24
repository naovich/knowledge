import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest} from './domain-model';
import {appendToNote} from './note-append';
import {saveNotion,type Notion} from './notion-model';
import type {NotionIdentity} from './notion-links-model';
import {NotionExercise,type ExerciseProposal} from './NotionExercise';

type LessonKind='lesson_initial'|'lesson_essentials'|'lesson_deep';
type Kind='examples'|'sheet'|'practical_case'|'exercise'|LessonKind;
type Tier='essentiel'|'utile'|'approfondissement';
type Level='beginner'|'intermediate'|'advanced'|'expert';
type Proposal=
  |{kind:'examples';examples:Array<{type:'concret'|'analogie'|'contre-exemple'|'application';text:string}>}
  |{kind:'sheet';keyPoints:string[];definitions:Array<{term:string;definition:string}>;examples:string[];pitfalls:string[];questions:string[]}
  |{kind:'practical_case';context:string;instruction:string;criteria:string[];referenceAnswer:string;hint:string}
  |ExerciseProposal
  |{kind:LessonKind;sections:Array<{heading:string;text:string;tier?:Tier}>};
const lessons:Array<[LessonKind,string,string]>=[
  ['lesson_initial','Cours pour démarrer de zéro','cours de zéro'],
  ['lesson_essentials','Cours 80/20 : l’essentiel','cours 80/20'],
  ['lesson_deep','Cours approfondi','cours approfondi'],
];
const kinds:Array<[Kind,string]>=[['examples','Générer des exemples'],['sheet','Générer une fiche de révision'],['practical_case','Générer un cas pratique'],['exercise','Commencer un exercice']];
const tierLabel:Record<Tier,string>={essentiel:'Essentiel',utile:'Utile',approfondissement:'Pour aller plus loin'};
const isLesson=(proposal:Proposal):proposal is Extract<Proposal,{kind:LessonKind}>=>proposal.kind.startsWith('lesson_');
const kindName=(kind:Kind)=>kind==='examples'?'exemples':kind==='sheet'?'fiche':kind==='practical_case'?'cas pratique':kind==='exercise'?'exercice':lessons.find(item=>item[0]===kind)![2];
/** A section becomes a subheading and one paragraph (which keeps its line breaks): 14 blocks at most. */
const lessonBlockRoom=14;
function lessonBlocks(lesson:Extract<Proposal,{kind:LessonKind}>){
  return lesson.sections.flatMap(section=>[
    {kind:'subheading' as const,text:(section.tier?tierLabel[section.tier]+' · ':'')+section.heading},
    {kind:'paragraph' as const,text:section.text},
  ]);
}
const levels:Array<[Level,string]>=[['beginner','Débutant'],['intermediate','Intermédiaire'],['advanced','Avancé'],['expert','Expert']];
const levelName=Object.fromEntries(levels) as Record<Level,string>;
const exampleType={concret:'Exemple concret',analogie:'Analogie','contre-exemple':'Contre-exemple',application:'Application'} as const;

/** Renders a revision sheet as plain text for the personal note. */
function sheetText(sheet:Extract<Proposal,{kind:'sheet'}>){
  const section=(title:string,items:string[])=>items.length?[title,...items.map(item=>'- '+item)].join('\n'):'';
  return [section('Points clés',sheet.keyPoints),section('Définitions',sheet.definitions.map(item=>item.term+' : '+item.definition)),
    section('Exemples',sheet.examples),section('Pièges',sheet.pitfalls),section('Questions pour te tester',sheet.questions)].filter(Boolean).join('\n\n');
}

/**
 * Course content written by the AI for this notion (examples, revision sheet, practical case, guided exercise, lessons).
 * An exercise is practice only and is never saved; other content is saved only when the
 * learner chooses to; saved content is marked with an « IA » source and stays editable or removable in the notion editor.
 */
export function NotionEnrichment({identity,notion,practice=false,onUpdated,onNoteChanged}:{/** Only the guided exercise, to practise at once. */practice?:boolean;identity:NotionIdentity;notion:Notion;onUpdated:(notion:Notion)=>void;onNoteChanged?:()=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState('');
  const [level,setLevel]=useState<Level|''>(''),[result,setResult]=useState<{proposal:Proposal;level:Level}|null>(null);
  const base='/api/domains/'+encodeURIComponent(identity.domainId)+'/courses/'+encodeURIComponent(identity.courseId)+
    '/sections/'+encodeURIComponent(identity.sectionId)+'/notions/'+encodeURIComponent(identity.notionId);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{enabled:boolean}>('/api/notion-enrichment',c.signal).then(value=>{if(!c.signal.aborted)setEnabled(value.enabled===true);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  async function generate(kind:Kind){
    if(busy)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setDone('');setResult(null);
    try{
      const answer=await domainRequest<{proposal:Proposal;level:Level}>(base+'/enrich',c.signal,'POST',{kind,...(level?{level}:{})});
      if(!c.signal.aborted)setResult(answer);
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'L’IA n’a pas pu proposer ce contenu.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  async function save(){
    if(!result||busy||result.proposal.kind==='exercise')return;
    const {proposal}=result,c=new AbortController();request.current=c;
    const label='Assistant IA, '+new Date().toLocaleDateString('fr-FR')+' ('+kindName(proposal.kind)+', '+levelName[result.level].toLowerCase()+')';
    setBusy(true);setError('');
    try{
      if(proposal.kind==='sheet'){
        const written=await appendToNote(base+'/learning-note','Fiche de révision ('+label+') :',sheetText(proposal),c.signal);
        if(c.signal.aborted)return;
        onNoteChanged?.();setDone(written?'Fiche ajoutée à ta note personnelle.':'Cette fiche est déjà à la fin de ta note personnelle.');
      }else{
        if(notion.sources.length>=30)throw new Error('La notion a déjà 30 sources : retires-en une avant d’ajouter ce contenu.');
        const sources=[...notion.sources,{kind:'ai' as const,label}];
        const patch=proposal.kind==='examples'
          ?{blocks:[...notion.blocks,...proposal.examples.map(item=>({kind:'example' as const,text:exampleType[item.type]+' : '+item.text}))],sources}
          :isLesson(proposal)?{blocks:[...notion.blocks,...lessonBlocks(proposal)],sources}
          :{practicalCase:{context:proposal.context,instruction:proposal.instruction,criteria:proposal.criteria,referenceAnswer:proposal.referenceAnswer,hint:proposal.hint},sources};
        if('blocks' in patch&&(patch.blocks?.length??0)>100)throw new Error('La notion a déjà trop de blocs (100 au plus) : retires-en avant d’ajouter ce contenu.');
        const updated=await saveNotion(identity,identity.notionId,patch,notion.revision,c.signal);
        if(c.signal.aborted)return;
        onUpdated(updated);
        setDone(proposal.kind==='examples'?'Exemples ajoutés à la notion, avec la source « IA ». Tu peux les modifier ou les retirer dans l’éditeur.'
          :isLesson(proposal)?'Cours ajouté à la fin de la notion, avec la source « IA ». Tu peux le modifier ou le retirer dans l’éditeur.'
          :'Cas pratique enregistré dans la notion, avec la source « IA ». Tu peux le réviser depuis la page Révision, ou le modifier dans l’éditeur.');
      }
      setResult(null);
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible d’enregistrer ce contenu.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  if(!enabled)return null;
  const proposal=result?.proposal;
  const lessonFull=notion.blocks.length>100-lessonBlockRoom;
  // An open exercise holds the learner's unsaved answer: close it before asking for something else.
  const practising=proposal?.kind==='exercise';
  return <section className={practice?'notion-practice':'notion-tutor'} aria-labelledby={id} aria-busy={busy}>
    <h2 id={id}>{practice?'Exercice guidé':'Compléter avec l’IA'}</h2>
    {practice?<p>L’IA écrit un exercice à partir de cette notion, avec des étapes et des indices. C’est un entraînement, sans note. Le contenu de la notion est envoyé à l’IA.</p>:
      <p>Le contenu de la notion est envoyé à l’IA. Rien n’est ajouté sans ton accord ; le contenu ajouté est marqué comme venant de l’IA.</p>}
    <label>Adapter au niveau{' '}
      <select value={level} disabled={busy} onChange={event=>setLevel(event.currentTarget.value as Level|'')}>
        <option value="">Niveau du cours</option>
        {levels.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {!practice&&<><div className="notion-tutor-actions" role="group" aria-label="Rédiger un cours sur cette notion">
      {lessons.map(([kind,label])=><button key={kind} type="button" className="secondary" disabled={busy||lessonFull||practising} onClick={()=>void generate(kind)}>{label}</button>)}
    </div>
    {lessonFull&&<p>La notion a trop de blocs pour recevoir un cours ({100-lessonBlockRoom} au plus avant l’ajout) : retires-en dans l’éditeur.</p>}</>}
    <div className="notion-tutor-actions">{kinds.filter(([kind])=>(kind==='exercise')===practice).map(([kind,label])=><button key={kind} type="button" className={practice?'primary':'secondary'} disabled={busy||practising} onClick={()=>void generate(kind)}>{label}</button>)}</div>
    {busy&&!proposal&&<p role="status">{practice?'L’IA écrit ton exercice…':'L’IA prépare sa proposition…'}</p>}
    {error&&<p role="alert">{error}</p>}
    {done&&<p role="status">{done}</p>}
    {proposal&&<div className="notion-tutor-messages" role={proposal.kind==='exercise'?undefined:'status'}>
      <p hidden={practice}><strong>Proposition de l’IA</strong> · niveau {levelName[result!.level].toLowerCase()}</p>
      {proposal.kind==='examples'&&<ul>{proposal.examples.map((item,index)=><li key={index}><strong>{exampleType[item.type]}</strong><p>{item.text}</p></li>)}</ul>}
      {proposal.kind==='sheet'&&<p style={{whiteSpace:'pre-wrap'}}>{sheetText(proposal)}</p>}
      {isLesson(proposal)&&proposal.sections.map((section,index)=><div key={index}>
        <h3>{section.tier&&<span className="notion-lesson-tier">{tierLabel[section.tier]} · </span>}{section.heading}</h3>
        <p style={{whiteSpace:'pre-wrap'}}>{section.text}</p>
      </div>)}
      {proposal.kind==='practical_case'&&<>
        <p><strong>Contexte</strong></p><p style={{whiteSpace:'pre-wrap'}}>{proposal.context}</p>
        <p><strong>Consigne</strong> : {proposal.instruction}</p>
        <p><strong>Critères</strong></p><ul>{proposal.criteria.map(item=><li key={item}>{item}</li>)}</ul>
        <details><summary>Corrigé et indice (ne pas lire avant de t’entraîner)</summary><p style={{whiteSpace:'pre-wrap'}}>{proposal.referenceAnswer}</p><p>Indice : {proposal.hint}</p></details>
      </>}
      {proposal.kind==='exercise'&&<NotionExercise key={JSON.stringify(proposal)} exercise={proposal} onClose={()=>setResult(null)}/>}
      {proposal.kind!=='exercise'&&<div className="notion-tutor-actions">
        <button type="button" className="primary" disabled={busy} onClick={()=>void save()}>{proposal.kind==='sheet'?'Ajouter à ma note':proposal.kind==='examples'||isLesson(proposal)?'Ajouter à la notion':notion.practicalCase?'Remplacer le cas pratique de la notion':'Enregistrer comme cas pratique'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>setResult(null)}>Ignorer</button>
      </div>}
    </div>}
  </section>;
}
