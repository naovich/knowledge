const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
type Input={notionId:string;notionName:string;support:string};
const controls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
function validText(value:unknown,limit:number):value is string{
  return typeof value==='string'&&value.length<=limit&&value.isWellFormed()&&value.trim().length>0&&!controls.test(value);
}
export function readOpenQuestionInput(value:unknown):Input|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const row=value as Record<string,unknown>;
  if(Object.keys(row).length!==3||typeof row.notionId!=='string'||!idPattern.test(row.notionId)||
    !validText(row.notionName,250)||/[\n\r]/u.test(row.notionName)||!validText(row.support,16_000))return null;
  return {notionId:row.notionId,notionName:row.notionName,support:row.support};
}
/** A deterministic question for pilot exercises, not a semantic evaluator. */
export function openQuestionMock(input:Input){
  return {
    mode:'mock',
    notionId:input.notionId,
    prompt:'Explique « '+input.notionName+' » avec tes propres mots.',
    support:input.support,
  } as const;
}
