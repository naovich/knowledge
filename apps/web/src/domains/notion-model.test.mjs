import assert from 'node:assert/strict';
import test from 'node:test';
import { asDraft,blockLabels,createNotion,getNotion,normalizeNotion,notionChanges,notionConflictFields,readNotionDraft,relocateNotionDraft,
  safeSourceUrl,saveNotion,shift,storeNotionDraft } from './notion-model.ts';

const blank={name:'Bayes',title:'',definition:'',explanation:'',example:'',caution:'',blocks:[],sources:[]};

test('blocs internes typés, ordre stable, listes et références sans contenu exécutable',()=>{
  const base=asDraft(blank);
  const blocks=Object.keys(blockLabels).map(kind=>({key:kind,kind,value:kind==='list'?'  Première ligne\n\n Deuxième ligne  ':' Texte <script> '}));
  blocks.push({key:'empty',kind:'paragraph',value:'  '});
  const data=normalizeNotion({...base,blocks:shift(blocks,1,-1),sources:[
    {key:'unsafe',kind:'web',label:'Ne pas lier',url:'javascript:alert(1)',locator:''},
    {key:'ai',kind:'ai',label:'Origine IA',url:'',locator:'Extrait vérifié'},
    {key:'web',kind:'web',label:'Référence',url:'https://example.test',locator:'p. 10'},
  ]});
  assert.equal(data.values.blocks.length,7);
  assert.equal(data.values.blocks[0].kind,'heading');
  assert.equal(data.values.blocks[1].text,'Texte <script>');
  assert.deepEqual(data.values.blocks.find(block=>block.kind==='list').items,['Première ligne','Deuxième ligne']);
  assert.ok(data.issues.unsafe);
  assert.equal(data.values.sources[0].url,undefined);
  assert.equal(data.values.sources[1].kind,'ai');
  assert.equal(data.values.sources[2].url,'https://example.test/');
  assert.equal(safeSourceUrl('https://person@host.test/page'),null);
  assert.equal(safeSourceUrl('data:text/html,test'),null);
  assert.deepEqual(notionChanges(blank,blank),{});
  assert.deepEqual(Object.keys(notionChanges(blank,data.values)),['blocks','sources']);
});

test('la création utilise uniquement le nom et les modifications utilisent la révision de la notion',async t=>{
  const got=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    got.push([path,options.method,options.body?JSON.parse(options.body):null]);
    return Response.json({notion:{name:'Bayes'}});
  });
  const scope={domainId:'d',courseId:'c',sectionId:'s'},signal=new AbortController().signal;
  await createNotion(scope,' Bayes ',signal);
  await getNotion(scope,'n',signal);
  await saveNotion(scope,'n',{definition:'Definition'},3,signal);
  const base='/api/domains/d/courses/c/sections/s/notions';
  assert.deepEqual(got,[[base,'POST',{name:'Bayes'}],[base+'/n','GET',null],[base+'/n','PATCH',{definition:'Definition',expectedRevision:3}]]);
});

// E1-US07 — a real session draft (written by storeNotionDraft, as the editor does) carried by a notion move.
function storage(){
  const values=new Map();
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),values};
}
function useSessionStorage(t){
  const value=storage(),previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value});
  t.after(()=>previous?Object.defineProperty(globalThis,'sessionStorage',previous):Reflect.deleteProperty(globalThis,'sessionStorage'));
  return value;
}
const from={domainId:'d',courseId:'c',sectionId:'from'},to={...from,sectionId:'to'};
const at=(revision,fields={})=>({...blank,name:'Rejeu',definition:'Relire sans double effet.',id:'0000000a-0000-4000-8000-000000000000',
  sectionId:'from',revision,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-0'+revision+'T00:00:00.000Z',...fields});
const movedFrom=(notion,fields={})=>({...notion,sectionId:'to',revision:notion.revision+1,updatedAt:'2026-02-01T00:00:00.000Z',...fields});
/** Phase the editor opens in for a restored draft (same rule as NotionEditor). */
const phase=(restored,notion)=>!restored?'saved':restored.baseline.revision===notion.revision?'recovered':'conflict';

test('déplacement confirmé : le brouillon local suit la notion avec la révision et le nom renvoyés, sans perdre la saisie',t=>{
  const store=useSessionStorage(t),notion=at(2);
  assert.equal(storeNotionDraft(from,notion,{...asDraft(notion),definition:'Ma définition locale'}),true);
  const moved=movedFrom(notion,{name:'Rejeu de messages'});
  assert.equal(relocateNotionDraft(from,to,notion.id,{notion:moved,expectedRevision:2}),'rebased');
  assert.equal(readNotionDraft(from,notion),null,'the old location no longer offers it');
  assert.equal(store.values.size,1);
  const restored=readNotionDraft(to,moved);
  assert.deepEqual([restored.baseline.revision,restored.baseline.name,restored.baseline.sectionId],[3,'Rejeu de messages','to']);
  assert.equal(phase(restored,moved),'recovered');
  // Resuming sends only the local edit, against the moved revision: the move's rename is not reverted.
  assert.deepEqual(notionChanges(restored.baseline,normalizeNotion(restored.draft).values),{definition:'Ma définition locale'});
});

test('déplacement confirmé : un nom modifié localement et renommé par le déplacement reste un conflit',t=>{
  useSessionStorage(t);
  const notion=at(2);
  storeNotionDraft(from,notion,{...asDraft(notion),name:'Rejeu local',definition:'Locale'});
  const moved=movedFrom(notion,{name:'Rejeu de messages'});
  assert.equal(relocateNotionDraft(from,to,notion.id,{notion:moved,expectedRevision:2}),'conflict');
  const restored=readNotionDraft(to,moved);
  assert.deepEqual([restored.baseline.revision,restored.baseline.name],[2,'Rejeu']);
  assert.equal(phase(restored,moved),'conflict');
  const mine=normalizeNotion(restored.draft).values;
  assert.deepEqual([mine.name,mine.definition],['Rejeu local','Locale']);
  assert.deepEqual(notionConflictFields(restored.baseline,mine,moved),['name'],'re-applying is blocked on the name');

  // Without a rename, the local name edit is kept and the moved revision is installed.
  const other={...from,sectionId:'other'};
  storeNotionDraft(from,notion,{...asDraft(notion),name:'Rejeu local'});
  const plain=movedFrom(notion,{sectionId:'other'});
  assert.equal(relocateNotionDraft(from,other,notion.id,{notion:plain,expectedRevision:2}),'rebased');
  const kept=readNotionDraft(other,plain);
  assert.deepEqual(notionChanges(kept.baseline,normalizeNotion(kept.draft).values),{name:'Rejeu local'});
  assert.equal(kept.baseline.revision,3);
});

test('déplacement confirmé : un brouillon fondé sur une révision périmée ne devient jamais sûr',t=>{
  useSessionStorage(t);
  const old=at(1,{definition:'Ancienne définition'});
  storeNotionDraft(from,old,{...asDraft(old),example:'Mon exemple'});
  // Another tab saved revision 2, then the move was checked against that revision 2.
  const serverRev2=at(2,{definition:'Définition d’un autre onglet'}),moved=movedFrom(serverRev2);
  assert.equal(relocateNotionDraft(from,to,old.id,{notion:moved,expectedRevision:2}),'conflict');
  const restored=readNotionDraft(to,moved);
  assert.equal(restored.baseline.revision,1);
  assert.equal(phase(restored,moved),'conflict');
  assert.equal(restored.draft.example,'Mon exemple');
  assert.ok(Object.hasOwn(notionChanges(restored.baseline,moved),'definition'),'the other edit stays visible as a remote change');
  // Same revision number but different content is not trusted either.
  const elsewhere={...from,sectionId:'x'};
  storeNotionDraft(from,serverRev2,{...asDraft(serverRev2),example:'Autre'});
  assert.equal(relocateNotionDraft(from,elsewhere,old.id,
    {notion:movedFrom(serverRev2,{sectionId:'x',definition:'Autre texte'}),expectedRevision:2}),'conflict');
});

test('déplacement incertain : brouillon proposé aux deux endroits ; un brouillon différent déjà à destination n’est pas écrasé',t=>{
  const store=useSessionStorage(t),notion=at(2);
  storeNotionDraft(from,notion,{...asDraft(notion),definition:'Saisie à garder'});
  assert.equal(relocateNotionDraft(from,to,notion.id),'copied');
  assert.equal(store.values.size,2);
  assert.equal(readNotionDraft(from,notion).draft.definition,'Saisie à garder');
  const moved=movedFrom(notion);
  const there=readNotionDraft(to,moved);
  assert.deepEqual([there.draft.definition,there.baseline.revision,phase(there,moved)],['Saisie à garder',2,'conflict']);
  // If the move is later confirmed, the identical uncertain copy may be upgraded.
  assert.equal(relocateNotionDraft(from,to,notion.id,{notion:moved,expectedRevision:2}),'rebased');
  assert.equal(readNotionDraft(to,moved).baseline.revision,3);

  // A different draft already stored at the destination is left alone, and so is the source.
  const other=at(2,{id:'0000000b-0000-4000-8000-000000000000'});
  storeNotionDraft(from,other,{...asDraft(other),definition:'Source'});
  storeNotionDraft(to,{...other,sectionId:'to'},{...asDraft(other),definition:'Déjà à destination'});
  assert.equal(relocateNotionDraft(from,to,other.id,{notion:movedFrom(other),expectedRevision:2}),'kept');
  assert.equal(readNotionDraft(to,movedFrom(other)).draft.definition,'Déjà à destination');
  assert.equal(readNotionDraft(from,other).draft.definition,'Source');
});

test('cas pratique explicite, corrigé distinct et conflit indépendant des autres champs', () => {
  const draft={...asDraft(blank),practicalCase:{
    context:'La première mesure ne ressemble pas aux suivantes.',
    instruction:'Justifie une méthode de vérification.',
    criteria:'Formuler une hypothèse\nDécrire le test',
    referenceAnswer:'Comparer les mesures contre un instrument étalonné.',
  }};
  const {values,issues}=normalizeNotion(draft);
  assert.deepEqual(issues,{});
  assert.deepEqual(values.practicalCase.criteria,['Formuler une hypothèse','Décrire le test']);
  assert.deepEqual(Object.keys(notionChanges(blank,values)),['practicalCase']);
  assert.deepEqual(notionChanges(values,blank),{practicalCase:null});
  const leaked={...draft,practicalCase:{...draft.practicalCase,instruction:draft.practicalCase.referenceAnswer}};
  assert.ok(normalizeNotion(leaked).issues.practicalCase);
  assert.equal(values.practicalCase.hint,undefined);
  const hinted={...draft,practicalCase:{...draft.practicalCase,hint:'  Songe à la répétabilité de la mesure. ' }};
  assert.deepEqual(normalizeNotion(hinted).issues,{});
  assert.equal(normalizeNotion(hinted).values.practicalCase.hint,'Songe à la répétabilité de la mesure.');
  const leakedHint={...draft,practicalCase:{...draft.practicalCase,hint:draft.practicalCase.referenceAnswer}};
  assert.ok(normalizeNotion(leakedHint).issues.practicalCase);
  const remote={...values,practicalCase:{...values.practicalCase,instruction:'Autre consigne.'}};
  assert.deepEqual(notionConflictFields(blank,values,remote),['practicalCase']);
});
