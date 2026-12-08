import { randomInt, randomUUID } from 'node:crypto';
import { revisionQuizContractVersion, type RevisionQuizRequestV1, type PreparedRevisionQuizQuestionV1 } from './revision-quiz.ts';

/** Explicitly simulated quote-recognition pilot, not semantic question generation. */
export const revisionQuizMockGenerator = {
  async generate(request: RevisionQuizRequestV1): Promise<PreparedRevisionQuizQuestionV1> {
    const source=request.support[0]!, block=source.blocks[0]!;
    const words=block.text.trim().replace(/\s+/gu,' ').split(' ');
    const excerpt=Array.from(words.slice(0,24).join(' ')).slice(0,125).join('').trim();
    if (!excerpt) throw new Error('Empty mock source excerpt.');
    const candidates=[
      {text:excerpt,correct:true,explanation:'Cet extrait reprend le début du passage cité.'},
      {text:'Ce passage n’a pas de texte.',correct:false,explanation:'Le passage contient un extrait vérifié.'},
      {text:'Aucune citation n’est associée à ce passage.',correct:false,explanation:'Une citation est reliée à la correction.'},
      {text:'Le document ne fournit aucun passage vérifiable.',correct:false,explanation:'La référence ci-dessous permet de vérifier le passage.'},
    ].filter((entry,index,all)=>all.findIndex(other=>other.text===entry.text)===index).slice(0,3);
    for(let i=candidates.length-1;i>0;i--){const j=randomInt(i+1);[candidates[i],candidates[j]]=[candidates[j]!,candidates[i]!];}
    const correctChoiceId='c'+(1+candidates.findIndex(choice=>choice.correct));
    return {
      contractVersion:revisionQuizContractVersion,kind:'revision_quiz_single_choice',questionId:randomUUID(),
      targetNotionId:request.target.notionId,
      stem:'QCM simulé : quel extrait figure au début du passage choisi ?',
      choices:candidates.map(({text},index)=>({choiceId:'c'+(index+1),text})),
      correctChoiceId,
      choiceExplanations:candidates.map(({explanation},index)=>({choiceId:'c'+(index+1),explanation})),
      improvementHint:'Relis le début du passage cité et repère les mots clés.',
      references:[{sourceId:source.sourceId,blockIds:[block.blockId]}],
    };
  },
};
