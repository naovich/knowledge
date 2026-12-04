export const imageAccept='.png,.jpg,.jpeg,image/png,image/jpeg';
export const imageLimitMiB=8;
export function isPreviewableImageType(mimeType:unknown):mimeType is 'image/png'|'image/jpeg'{
  return mimeType==='image/png'||mimeType==='image/jpeg';
}
export function imageFileError(file:Pick<File,'name'|'size'>){
  if(!file.size)return 'Choisis une image non vide.';
  if(!/\.(?:png|jpe?g)$/iu.test(file.name))return 'Choisis une image PNG ou JPEG.';
  if(file.size>imageLimitMiB*1024*1024)return 'Cette image dépasse la taille maximale de '+imageLimitMiB+' Mio.';
  return '';
}
