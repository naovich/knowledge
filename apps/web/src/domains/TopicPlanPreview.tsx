import {plainDisclosure} from '../ui/wording';
import {useDemoTools} from '../ui/demo-tools';
import {topicSkeletonLimits} from '../../../../packages/topic-skeleton-limits.mts';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';
import {readStructureSnapshot,type StructureSnapshot} from './structure-model';
import {useEffect,useId,useRef,useState} from 'react';
import type {Course,TargetLevel} from './course-model';
import {coursePlanLevelLabels} from './course-plan-model';
import {generateS3MockTopicPlan,readS3TopicModelEnabled,S3CoursePlanApiError,type S3Capability} from './s3-course-plan-api';
import {readTopicPlanInput,readTopicDraft,saveTopicDraft,deleteTopicDraft,topicClarificationQuestion,topicPlanLimits,type TopicPlanInput,type TopicPlanPreview as Preview} from './topic-plan-model';

/* E3-US01 first slice: read-only S3 mock preview from a topic. Independent from the multi-source workflow. */

const topicErrors:Record<string,string>={
  S3_DISABLED:'La création de plan n’est pas activée. Aucun aperçu depuis un sujet ne peut être créé.',
  S3_UNAVAILABLE:'Le mode démonstration est indisponible. Aucun aperçu n’a été créé ; réessaie plus tard.',
  S3_TIMEOUT:'Le mode démonstration n’a pas répondu à temps. Aucun aperçu n’a été créé.',
  S3_INVALID_RESPONSE:'Le mode démonstration a renvoyé une réponse inattendue. Aucun aperçu n’a été créé.',
  S3_COURSE_CHANGED:'Le cours a changé pendant la demande. Aucun aperçu n’a été créé ; relance-la.',
};
const topicModelErrors:Record<string,string>={
  S3_TOPIC_MODEL_DISABLED:'Le plan par l’IA depuis un sujet est désactivé sur ce serveur.',
  S3_UNAVAILABLE:'L’IA est indisponible. Aucun plan n’a été créé ; réessaie plus tard.',
  S3_TIMEOUT:'L’IA n’a pas répondu à temps. Aucun plan n’a été créé ; réessaie.',
  S3_INVALID_RESPONSE:'L’IA n’a pas produit de plan valide. Aucun plan n’a été créé ; réessaie ou précise le sujet.',
  S3_COURSE_CHANGED:topicErrors.S3_COURSE_CHANGED!,
};

type TopicPlanProps={domainId:string;course:Course;capability:S3Capability|null};

export function TopicPlanPreview(props:TopicPlanProps){
  // Reset even if a future caller keeps the surrounding panel mounted during navigation.
  return <ScopedTopicPlanPreview key={JSON.stringify([props.domainId,props.course.id])} {...props}/>;
}

function ScopedTopicPlanPreview({domainId,course,capability}:TopicPlanProps){
  const id=useId();
  const [topic,setTopic]=useState(''),[objective,setObjective]=useState(''),[level,setLevel]=useState<TargetLevel|''>('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [invalidField,setInvalidField]=useState<'topic'|'objective'|'targetLevel'|null>(null);
  const [preview,setPreview]=useState<Preview|null>(null),[dirty,setDirty]=useState(false);
  function readSaved(){try{return readTopicDraft(domainId,course.id);}catch{return {raw:null,preview:null};}}
  const [saved,setSaved]=useState(readSaved);
  const [confirmDelete,setConfirmDelete]=useState(false),[localConflict,setLocalConflict]=useState(false);
  const [review,setReview]=useState<{preview:Preview;revision:number;existing:number}|null>(null);
  const [adding,setAdding]=useState(false),[added,setAdded]=useState<Preview|null>(null);
  const [reviewing,setReviewing]=useState(false);
  const effectiveReview=review?.preview===preview&&preview.courseRevision===course.revision?review:null;
  const integrationHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(effectiveReview)integrationHeading.current?.focus();},[effectiveReview]);
  const [pendingReplace,setPendingReplace]=useState<TopicPlanInput|null>(null);
  const [clarification,setClarification]=useState<{input:TopicPlanInput;question:string}|null>(null);
  const clarificationHeading=useRef<HTMLHeadingElement>(null),objectiveField=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{if(clarification)clarificationHeading.current?.focus();},[clarification]);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  // The AI writes the outline when this server allows it; otherwise the S3 mock simulation stays available.
  const [aiAvailable,setAiAvailable]=useState<boolean|null>(null),[checkFailed,setCheckFailed]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    readS3TopicModelEnabled(domainId,course.id,abort.signal).then(value=>{if(!abort.signal.aborted)setAiAvailable(value);},
      ()=>{if(!abort.signal.aborted){setAiAvailable(false);setCheckFailed(true);}});
    return ()=>abort.abort();
  },[domainId,course.id]);
  const ai=aiAvailable===true;
  const demo=useDemoTools();
  const enabled=ai||(demo&&capability?.enabled===true);
  const shownAi=preview?preview.executionMode==='model':ai;

  async function run(input:TopicPlanInput,confirmed=false){
    if(request.current)return;
    if(!enabled){setError(topicErrors.S3_DISABLED!);return;}
    const mode=ai?'model' as const:'mock' as const,errors=ai?topicModelErrors:topicErrors;
    setClarification(null);
    if(preview&&dirty&&!confirmed){setPendingReplace(input);return;}
    setPendingReplace(null);setError('');setNotice('');setInvalidField(null);
    const abort=new AbortController();request.current=abort;setBusy(true);
    try{
      const next=await generateS3MockTopicPlan(domainId,course.id,input,abort.signal,mode);
      if(abort.signal.aborted||request.current!==abort)return;
      setPreview(next);setDirty(false);setReview(null);setAdded(null);
      setNotice(mode==='model'?'Plan proposé par l’IA. Relis-le : rien n’a été ajouté au cours et aucune source n’a été utilisée.':
        'Plan de démonstration prêt. Rien n’a été ajouté au cours et aucun document n’a été utilisé.');
    }catch(cause){
      if(abort.signal.aborted||request.current!==abort)return;
      const code=cause instanceof S3CoursePlanApiError?cause.code:'';
      setError(errors[code]??(cause instanceof Error?cause.message:'La demande n’a pas abouti. Aucun aperçu n’a été créé.'));
    }finally{if(request.current===abort){request.current=null;setBusy(false);}}
  }
  function submit(){
    const checked=readTopicPlanInput({topic,objective,targetLevel:level});
    if(!checked.ok){setError(checked.message);setInvalidField(checked.field);return;}
    const question=topicClarificationQuestion(checked.input);
    if(question){
      setError('');setInvalidField(null);setNotice('');setPendingReplace(null);
      setClarification({input:checked.input,question});
      return;
    }
    void run(checked.input);
  }
  function cancel(){
    request.current?.abort();request.current=null;setBusy(false);setReviewing(false);
    setNotice(preview?'Demande annulée. L’aperçu précédent est conservé.':'Demande annulée. Aucun aperçu n’a été créé.');
  }
  function remove(){
    setPreview(null);setDirty(false);setReview(null);setAdded(null);setPendingReplace(null);setError('');setClarification(null);
    setNotice('Aperçu depuis le sujet supprimé. Le cours est inchangé.');
  }
  function edit(update:(current:Preview)=>Preview){
    setPreview(current=>current?update(current):current);setDirty(true);setReview(null);setAdded(null);
    setNotice('Modifications locales non conservées. Tu peux enregistrer un brouillon dans ce navigateur ; rien n’est intégré.');
  }
  function saveLocally(){
    if(!preview||busy||localConflict)return;
    try{
      if(!saveTopicDraft(domainId,course.id,preview,saved.raw)){
        const latest=readSaved();setSaved(latest);setLocalConflict(Boolean(latest.preview));
        setError(latest.raw===null?'Le brouillon a été supprimé dans un autre onglet. Choisis à nouveau Enregistrer pour en créer un.':
          'Le brouillon a changé dans un autre onglet. Relis-le avant de le remplacer.');return;
      }
    }catch{setError('Impossible de conserver le brouillon. Vérifie que le titre et les étapes ne sont pas vides, puis que le stockage du navigateur est disponible.');return;}
    setSaved(readSaved());setDirty(false);setError('');setConfirmDelete(false);setLocalConflict(false);
    setNotice('Brouillon enregistré dans ce navigateur uniquement. Le cours est inchangé.');
  }
  function restoreLocally(){
    if(busy)return;
    const latest=readSaved();setSaved(latest);setConfirmDelete(false);setLocalConflict(false);
    if(!latest.preview){setError('Aucun brouillon lisible à reprendre ici.');return;}
    setPreview(latest.preview);setDirty(false);setReview(null);setAdded(null);setError('');setPendingReplace(null);setClarification(null);
    setTopic(latest.preview.topic);setObjective(latest.preview.objective);setLevel(latest.preview.targetLevel);
    setNotice('Brouillon repris sans nouvelle demande. Le cours est inchangé.');
  }
  function deleteLocally(){
    if(busy||saved.raw===null)return;
    try{
      if(!deleteTopicDraft(domainId,course.id,saved.raw)){
        setSaved(readSaved());setConfirmDelete(false);setError('Le brouillon a changé dans un autre onglet. Aucune suppression effectuée.');return;
      }
    }catch{setError('Impossible de supprimer le brouillon du navigateur.');return;}
    setSaved(readSaved());setConfirmDelete(false);setLocalConflict(false);setError('');
    if(preview)setDirty(true);
    setNotice('Brouillon supprimé de ce navigateur. Le cours est inchangé.');
  }
  async function reviewSkeleton(){
    if(!preview||request.current||preview.courseRevision!==course.revision)return;
    const validName=(name:string)=>name.trim().length>0&&name.trim().length<=topicSkeletonLimits.name&&!/[\r\n\t]/u.test(name.trim());
    if(!validName(preview.title)||preview.modules.length>topicSkeletonLimits.modules||
      preview.modules.reduce((n,module)=>n+module.items.length,0)>topicSkeletonLimits.chapters||
      preview.modules.some(module=>!validName(module.title)||module.items.some(item=>!validName(item.title)||item.description.length>topicSkeletonLimits.description))){
      setError('Vérifie les titres et réduis le plan à '+topicSkeletonLimits.modules+' modules, '+topicSkeletonLimits.chapters+' chapitres et '+topicSkeletonLimits.description+' caractères par description.');return;
    }
    const abort=new AbortController();request.current=abort;setBusy(true);setReviewing(true);setError('');setReview(null);setNotice('');
    try{
      const snapshot=await readStructureSnapshot(domainId,course.id,abort.signal);
      if(!abort.signal.aborted&&request.current===abort)setReview({preview,revision:snapshot.structureRevision,existing:snapshot.nodes.length});
    }catch(cause){if(!abort.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible de lire la structure actuelle.');}
    finally{if(request.current===abort){request.current=null;setBusy(false);setReviewing(false);}}
  }
  async function applySkeleton(){
    if(!effectiveReview||!preview||request.current)return;
    const abort=new AbortController();request.current=abort;setBusy(true);setAdding(true);setError('');
    try{
      const applied=await domainRequest<StructureSnapshot&{replayed:boolean}>(`/api/domains/${domainId}/courses/${course.id}/structure/apply-topic`,
        abort.signal,'POST',{confirm:true,courseId:course.id,courseRevision:preview.courseRevision,expectedStructureRevision:effectiveReview.revision,
          targetLevel:preview.targetLevel,...(preview.executionMode==='model'?{generation:'model'}:{}),title:preview.title,modules:preview.modules.map(module=>({name:module.title,
            chapters:module.items.map(item=>({name:item.title,description:item.description}))}))});
      if(abort.signal.aborted||request.current!==abort)return;
      setAdded(preview);setReview(null);
      setNotice(applied.replayed?'Ce plan sans source est déjà dans le cours. Aucun doublon n’a été ajouté.':
        'Ébauche de sujet ajoutée au plan du cours, sans source ni notion. Les éléments existants sont conservés.');
      window.dispatchEvent(new CustomEvent('knowledge:course-structure-changed',{detail:{domainId,courseId:course.id}}));
    }catch(cause){if(!abort.signal.aborted){setReview(null);setError(cause instanceof Error?cause.message:'Ajout non vérifié. Relis le cours avant de réessayer.');}}
    finally{if(request.current===abort){request.current=null;setBusy(false);setAdding(false);}}
  }
  function download(){
    if(!preview||busy)return;
    const lines=[
      preview.title,'',
      preview.executionMode==='model'?'Plan proposé par l’IA, sans source : à vérifier. Aucun contenu n’a été ajouté au cours.':
        'Aperçu simulé, sans source. Aucun contenu n’a été ajouté au cours.',
      'Sujet : '+preview.topic,'Objectif : '+preview.objective,
      'Niveau cible : '+coursePlanLevelLabels[preview.targetLevel],'',
    ];
    preview.modules.forEach((module,moduleIndex)=>{
      lines.push(`${moduleIndex+1}. ${module.title}`);
      module.items.forEach((item,itemIndex)=>{
        lines.push(`  ${moduleIndex+1}.${itemIndex+1} ${item.title}`,`  ${item.description}`);
      });
      lines.push('');
    });
    if(preview.warnings.length)lines.push('Avertissements :',...preview.warnings.map(item=>'  - '+item.message),'');
    const blob=new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='knowledge-plan-sans-source.txt';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }
  const editItem=(moduleId:string,itemId:string,field:'title'|'description',value:string)=>edit(current=>({...current,
    modules:current.modules.map(module=>module.id!==moduleId?module:{...module,
      items:module.items.map(item=>item.id===itemId?{...item,[field]:value}:item)})}));

  if(aiAvailable===false&&!demo&&!preview&&saved.raw===null)return <section className="domains-conflict course-plan-controls" aria-labelledby={id+'heading'}>
    <h6 id={id+'heading'}>Préparer un plan depuis un sujet</h6>
    <p>{checkFailed?'Impossible de vérifier si l’IA est disponible. Recharge la page pour réessayer.':'L’IA n’est pas configurée : le plan depuis un sujet n’est pas disponible.'} Pour essayer sans IA, active le mode démonstration dans <Link to="/reglages" search={{section:'avance'}}>Réglages › Avancé</Link>.</p>
  </section>;
  return <section className="domains-conflict course-plan-controls" aria-labelledby={id+'heading'}>
    <h6 id={id+'heading'}>Préparer un plan depuis un sujet</h6>
    {ai?<p><strong>Plan proposé par l’IA.</strong> Seuls le sujet, l’objectif et le niveau cible sont envoyés à l’IA. Aucune source n’est lue, envoyée ni citée : le plan repose sur des connaissances générales, à vérifier. Rien n’est ajouté au cours sans ta confirmation.</p>:
      <p><strong>Mode démonstration, sans IA.</strong> Le plan est simulé à partir du sujet, de l’objectif et du niveau. Aucun document n’est lu, et rien n’est ajouté au cours.</p>}
    <label htmlFor={id+'topic'}><strong>Sujet</strong></label>
    <input id={id+'topic'} value={topic} maxLength={topicPlanLimits.topicMax} disabled={busy} aria-invalid={invalidField==='topic'}
      aria-describedby={id+'topic-hint'} onChange={event=>{setTopic(event.currentTarget.value);setInvalidField(null);setClarification(null);setPendingReplace(null);}}/>
    <small id={id+'topic-hint'}>{topicPlanLimits.topicMin} à {topicPlanLimits.topicMax} caractères, sur une ligne.</small>
    <label htmlFor={id+'objective'}><strong>Objectif d’apprentissage</strong></label>
    <textarea ref={objectiveField} id={id+'objective'} rows={3} value={objective} maxLength={topicPlanLimits.objectiveMax} disabled={busy}
      aria-invalid={invalidField==='objective'} aria-describedby={id+'objective-hint'}
      onChange={event=>{setObjective(event.currentTarget.value);setInvalidField(null);setClarification(null);setPendingReplace(null);}}/>
    <small id={id+'objective-hint'}>{topicPlanLimits.objectiveMin} à {topicPlanLimits.objectiveMax} caractères.</small>
    <label htmlFor={id+'level'}><strong>Niveau cible de l’aperçu</strong></label>
    <select id={id+'level'} value={level} disabled={busy} aria-invalid={invalidField==='targetLevel'}
      onChange={event=>{setLevel(event.currentTarget.value as TargetLevel|'');setInvalidField(null);setClarification(null);setPendingReplace(null);}}>
      <option value="">Choisir explicitement un niveau</option>
      {Object.entries(coursePlanLevelLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select>
    <div className="domains-actions">
      <button type="button" disabled={busy||!enabled||!!clarification||aiAvailable===null} onClick={submit}>
        {adding?'Ajout au cours…':reviewing?'Vérification du cours…':busy?(ai?'L’IA prépare le plan…':'Préparation du plan de démonstration…'):
          aiAvailable===null?'Vérification du service…':ai?'Proposer un plan avec l’IA':enabled?'Prévisualiser depuis ce sujet':'Mode démonstration désactivé'}
      </button>
      {busy&&!adding&&<button type="button" onClick={cancel}>Annuler la demande</button>}
    </div>
    {clarification&&<aside aria-labelledby={id+'clarification'}>
      <h6 id={id+'clarification'} ref={clarificationHeading} tabIndex={-1}>{clarification.question}</h6>
      <p>Un objectif concret aide à cadrer le plan : par exemple, « résoudre une équation du premier degré » plutôt que « apprendre les maths ». Rien n’a été envoyé.</p>
      <div className="domains-actions">
        <button type="button" className="primary" onClick={()=>{setClarification(null);objectiveField.current?.focus();}}>Préciser mon objectif</button>
        <button type="button" disabled={!enabled||busy} onClick={()=>{
          const input=clarification.input;setClarification(null);void run(input);
        }}>Garder cet objectif et prévisualiser</button>
      </div>
    </aside>}
    {pendingReplace&&<aside role="alert">
      <p>L’aperçu depuis le sujet contient des modifications locales. Confirme son remplacement.</p>
      <div className="domains-actions">
        <button type="button" onClick={()=>void run(pendingReplace,true)}>Remplacer l’aperçu modifié</button>
        <button type="button" onClick={()=>setPendingReplace(null)}>Garder l’aperçu actuel</button>
      </div>
    </aside>}
    {saved.raw!==null&&<div className="domains-actions" aria-label="Brouillon de sujet enregistré">
       {saved.preview?<button type="button" disabled={busy||(dirty&&!localConflict)} onClick={restoreLocally}>
        {dirty&&localConflict?'Remplacer l’aperçu modifié par le brouillon enregistré':'Reprendre le brouillon enregistré'}
      </button>:
        <p>Un brouillon illisible est présent dans ce navigateur.</p>}
      {dirty&&saved.preview&&!localConflict&&<p>Pour reprendre le brouillon enregistré, enregistre ou supprime d’abord l’aperçu modifié.</p>}
      {!confirmDelete?<button type="button" disabled={busy} onClick={()=>setConfirmDelete(true)}>Supprimer le brouillon enregistré</button>:<>
        <button type="button" disabled={busy} onClick={deleteLocally}>Confirmer la suppression du brouillon</button>
        <button type="button" onClick={()=>setConfirmDelete(false)}>Annuler la suppression</button>
      </>}
    </div>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {preview&&<section className="course-plan-draft" aria-label={shownAi?'Plan proposé par l’IA depuis le sujet':'Plan de démonstration depuis le sujet'}>
      <p className="course-plan-preview-label">{plainDisclosure(preview.disclosure)} · {shownAi?'Aperçu à relire':'Simulation en lecture seule'} · Niveau {coursePlanLevelLabels[preview.targetLevel]}</p>
      {preview.courseRevision<course.revision&&<p role="status">Le cours a changé depuis cet aperçu. Régénère-le pour reprendre avec sa version actuelle.</p>}
      <p>Sujet : {preview.topic}</p>
      <p>Objectif : {preview.objective}</p>
      <p><strong>Origine :</strong> {shownAi?'plan écrit par l’IA sans aucune source, à partir de connaissances générales.':'contenu simulé, sans aucun document.'} Aucune référence n’est affichée car aucune n’existe.</p>
      <label htmlFor={id+'title'}><strong>Titre de l’aperçu</strong></label>
      <input id={id+'title'} value={preview.title} maxLength={300} disabled={busy}
        onChange={event=>{const value=event.currentTarget.value;edit(current=>({...current,title:value}));}}/>
      {preview.modules.map((module,moduleIndex)=><section key={module.id} className="course-plan-module">
        <label><strong>{shownAi?'Module':'Module simulé'} {moduleIndex+1}</strong><input value={module.title} maxLength={300} disabled={busy}
          onChange={event=>{const value=event.currentTarget.value;edit(current=>({...current,modules:current.modules.map(item=>item.id===module.id?{...item,title:value}:item)}));}}/></label>
        <ol>{module.items.map((item,itemIndex)=><li key={item.id}>
          <label><strong>{shownAi?'Chapitre':'Étape simulée'} {itemIndex+1}</strong><input value={item.title} maxLength={300} disabled={busy}
            onChange={event=>editItem(module.id,item.id,'title',event.currentTarget.value)}/></label>
          <label>Objectif de l’étape<textarea rows={2} value={item.description} maxLength={4000} disabled={busy}
            onChange={event=>editItem(module.id,item.id,'description',event.currentTarget.value)}/></label>
          <p className="course-plan-provenance">{shownAi?'Origine : proposé par l’IA, sans source.':'Origine : simulée sans document (mode démonstration).'}</p>
        </li>)}</ol>
      </section>)}
      {preview.warnings.length>0&&<ul className="domains-warning">{preview.warnings.map((warning,index)=><li key={index}>{warning.message}</li>)}</ul>}
      <p>Le brouillon est enregistré uniquement sur demande dans ce navigateur. Tu peux aussi ajouter séparément son ébauche au cours, sans source.</p>
      {added===preview?<Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId:course.id}} search={{mode:'tree'}}>Ouvrir le plan du cours</Link>:
        !effectiveReview?<button type="button" disabled={busy||preview.courseRevision!==course.revision} onClick={()=>void reviewSkeleton()}>Préparer l’ajout au cours</button>:
        <section aria-labelledby={id+'topic-application'}>
          <h6 id={id+'topic-application'} ref={integrationHeading} tabIndex={-1}>Vérifier l’ébauche sans source</h6>
          <p>Ajout de {preview.modules.length} module(s) et {preview.modules.reduce((n,module)=>n+module.items.length,0)} chapitre(s).
            Les {effectiveReview.existing} éléments existants restent en place.</p>
          <p>Ébauche de sujet relue, sans référence ni notion. Aucune nouvelle demande.</p>
          <button type="button" className="primary" disabled={busy} onClick={()=>void applySkeleton()}>Confirmer l’ajout sans source</button>
          <button type="button" disabled={busy} onClick={()=>setReview(null)}>Annuler l’ajout</button>
        </section>}
      <div className="domains-actions">
        <button type="button" disabled={busy||!enabled}
          onClick={()=>void run({topic:preview.topic,objective:preview.objective,targetLevel:preview.targetLevel})}>Régénérer l’aperçu</button>
        <button type="button" disabled={busy||localConflict||Boolean(saved.raw&&!saved.preview)} onClick={saveLocally}>Enregistrer le brouillon sur cet appareil</button>
        <button type="button" disabled={busy} onClick={download}>Télécharger l’aperçu en texte</button>
        <button type="button" disabled={busy} onClick={remove}>Supprimer l’aperçu</button>
      </div>
    </section>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
