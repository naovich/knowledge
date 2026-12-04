const key=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('fr').replace(/\s+/gu,' ');

export function structuralNameOptions(choices:{id:string;label:string}[]){
  const classes=new Map<string,number>(),prefixes=new Map<string,number>();
  for(const item of choices){
    const text=key(item.label),prefix=text+'/'+item.id.slice(0,8);
    classes.set(text,(classes.get(text)??0)+1);
    prefixes.set(prefix,(prefixes.get(prefix)??0)+1);
  }
  if(!Array.from(classes.values()).some(count=>count>1))return choices;
  return choices.map(item=>{
    const text=key(item.label),short=item.id.slice(0,8);
    const ref=prefixes.get(text+'/'+short)===1?short:item.id;
    return (classes.get(text)??0)>1?{...item,label:item.label+' · Réf. '+ref}:item;
  });
}
