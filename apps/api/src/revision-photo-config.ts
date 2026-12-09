/** Never enable the image relay implicitly or route it to a guessed service. */
export function revisionPhotoOcrEnabledFromEnv(env:Readonly<Record<string,string|undefined>>):boolean{
  const flag=env.KNOWLEDGE_REVISION_PHOTO_OCR;
  if(flag===undefined||flag==='0')return false;
  if(flag!=='1')throw new Error('KNOWLEDGE_REVISION_PHOTO_OCR doit valoir 0 ou 1.');
  const port=env.KNOWLEDGE_S1_PORT;
  if(!port||!/^\d+$/.test(port)||!Number.isInteger(Number(port))||Number(port)<1||Number(port)>65535)
    throw new Error('La transcription de photos exige un KNOWLEDGE_S1_PORT explicite et valide.');
  return true;
}
