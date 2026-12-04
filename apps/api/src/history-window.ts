type Entry = {id:string;occurredAt:string};
export const newestFirst=(a:Entry,b:Entry)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt) ||
  (a.id===b.id?0:a.id>b.id?-1:1);

/** Maintain only a bounded recent window while scanning existing metadata. */
export function historyWindow<T extends Entry>(limit:number) {
  const values:T[]=[];
  return {
    add(value:T){
      if(values.length===limit&&newestFirst(values.at(-1)!,value)<=0)return;
      const place=values.findIndex(item=>newestFirst(value,item)<0);
      if(place<0)values.push(value);else values.splice(place,0,value);
      if(values.length>limit)values.pop();
    },
    values,
  };
}
