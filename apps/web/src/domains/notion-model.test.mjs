import assert from 'node:assert/strict';
import test from 'node:test';
import { asDraft,blockLabels,createNotion,getNotion,normalizeNotion,notionChanges,safeSourceUrl,saveNotion,shift } from './notion-model.ts';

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
