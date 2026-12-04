export type MediaKind='audio'|'video';
export const mediaAccept='.wav,audio/wav,audio/x-wav,.mp4,video/mp4';
export const mediaLimitMiB=25;
export function mediaKind(filename:string):MediaKind|null{
  return /\.wav$/iu.test(filename)?'audio':/\.mp4$/iu.test(filename)?'video':null;
}
export function mediaFileError(file:Pick<File,'name'|'size'>){
  if(!file.size)return 'Choisis un fichier audio ou vidéo non vide.';
  if(!mediaKind(file.name))return 'Choisis un fichier audio WAV ou une vidéo MP4.';
  if(file.size>mediaLimitMiB*1024*1024)return 'Ce média dépasse la taille maximale de '+mediaLimitMiB+' Mio.';
  return '';
}
export const isMediaKind=(value:unknown):value is MediaKind=>value==='audio'||value==='video';

export function validMediaTime(seconds:unknown):seconds is number{
  return typeof seconds==='number'&&Number.isFinite(seconds)&&seconds>=0&&Number.isSafeInteger(Math.round(seconds*1000));
}
export function formatMediaTime(seconds:number){
  const milliseconds=Math.round(seconds*1000), totalSeconds=Math.floor(milliseconds/1000);
  const hh=Math.floor(totalSeconds/3600), mm=Math.floor((totalSeconds%3600)/60), ss=totalSeconds%60;
  const fraction=milliseconds%1000;
  return (hh?hh+':'+String(mm).padStart(2,'0'):String(mm))+':'+String(ss).padStart(2,'0')+
    (fraction?','+String(fraction).padStart(3,'0').replace(/0+$/u,''):'');
}
