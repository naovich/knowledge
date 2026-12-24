import {join,resolve} from 'node:path';

// Which programs « pnpm start » runs and with which settings. No process is started here, so it can be tested.
const providers=[['anthropic','ANTHROPIC_API_KEY'],['openai','OPENAI_API_KEY'],['deepseek','DEEPSEEK_API_KEY'],['google','GOOGLE_GENERATIVE_AI_API_KEY'],['grok','XAI_API_KEY']];
const s3Models=['QUIZ','OPEN_QUESTION','TRUE_FALSE','FLASHCARD','ANSWER_FEEDBACK','TUTOR','ENRICHMENT','CHAPTER_WRITING','TOPIC','BOSS','QUALIFICATION'];
const services=[
  {id:'s1',folder:'s1-document-preparation-api',port:4331,without:'Tu ne pourras pas importer de document.'},
  {id:'s2',folder:'s2-semantic-analysis-api',port:4332,without:'Les documents ne seront pas analysés.'},
  {id:'s4',folder:'s4-research-critique-api',port:4334,without:'Knowledge ne cherchera rien sur le web.'},
];

function portOf(env,name,fallback){
  const raw=env[name];
  if(raw===undefined)return fallback;
  if(!/^\d+$/u.test(raw)||Number(raw)<1||Number(raw)>65535)throw new Error(name+' doit être un port valide.');
  return Number(raw);
}

/** The AI provider asked for, or the first one that has a key. */
export function chooseProvider(env){
  if(env.LLM_PROVIDER){
    const chosen=providers.find(([name])=>name===env.LLM_PROVIDER);
    if(!chosen)throw new Error('LLM_PROVIDER doit valoir '+providers.map(([name])=>name).join(', ')+'.');
    if(!env[chosen[1]])throw new Error('LLM_PROVIDER vaut '+chosen[0]+', mais '+chosen[1]+' est vide.');
    return chosen[0];
  }
  return providers.find(([,key])=>env[key])?.[0]??null;
}

export function launchPlan(env,root,exists){
  if(env.KNOWLEDGE_STORAGE_DRIVER==='postgres'&&!env.KNOWLEDGE_DATA_DIR)
    throw new Error('Avec PostgreSQL, indique dans KNOWLEDGE_DATA_DIR un dossier de données neuf et séparé.');
  const provider=chooseProvider(env),notes=[],programs=[];
  const keys=[...providers.map(([,key])=>key),'TAVILY_API_KEY'];
  // Only the programs that talk to an AI or to the web search receive the keys.
  const plain=Object.fromEntries(Object.entries(env).filter(([name])=>!keys.includes(name)));
  // An empty model means « the usual one of this provider », and keeps a model left in a service's own .env out of the way.
  const ai=provider?{...env,LLM_PROVIDER:provider,LLM_MODEL:env.LLM_MODEL??''}:plain;
  const node=process.execPath;
  const found={};
  for(const service of services){
    const upper=service.id.toUpperCase();
    const dir=resolve(root,env['KNOWLEDGE_'+upper+'_DIR']??join('..',service.folder));
    if(!exists(join(dir,'package.json'))){notes.push(service.folder+' est introuvable dans '+dir+'. '+service.without);continue;}
    if(service.id==='s4'&&!(provider&&env.TAVILY_API_KEY)){notes.push('Pas de recherche sur le web : il faut une clé d’IA et TAVILY_API_KEY.');continue;}
    const port=portOf(env,'KNOWLEDGE_'+upper+'_PORT',service.port);
    found[service.id]=port;
    programs.push({id:service.id,dir,port,build:true,command:[node,'dist/main.js'],env:{...ai,PORT:String(port),HOST:'127.0.0.1'}});
  }
  const flags=provider?Object.fromEntries(s3Models.map(name=>['KNOWLEDGE_S3_'+name+'_MODEL',env['KNOWLEDGE_S3_'+name+'_MODEL']??'1'])):{};
  const s3Port=portOf(env,'KNOWLEDGE_S3_PORT',4333);
  if(provider)programs.push({id:'s3',dir:join(root,'apps/s3'),port:s3Port,command:[node,'src/main.ts'],
    env:{...ai,...flags,KNOWLEDGE_S3_MODEL_MODE:'1',KNOWLEDGE_S3_PORT:String(s3Port)}});
  else notes.push('Aucune clé d’IA : l’application marche, mais sans plan, ni chapitre, ni correction par l’IA. Voir .env.example.');
  const apiPort=portOf(env,'KNOWLEDGE_API_PORT',4320),webPort=portOf(env,'KNOWLEDGE_WEB_PORT',5173);
  // Without S3 the API refuses to start if one of its options is on.
  const rest=provider?plain:Object.fromEntries(Object.entries(plain).filter(([name])=>!name.startsWith('KNOWLEDGE_S3_')));
  programs.push({id:'api',essential:true,dir:join(root,'apps/api'),port:apiPort,command:[node,'src/main.ts'],env:{...rest,...flags,
    KNOWLEDGE_DATA_DIR:resolve(root,env.KNOWLEDGE_DATA_DIR??'.knowledge-data'),
    KNOWLEDGE_S2_MODE:found.s2?(env.KNOWLEDGE_S2_MODE??(provider?'llm':'mock')):'off',
    KNOWLEDGE_S4_MODE:found.s4?(env.KNOWLEDGE_S4_MODE??'llm'):'off',
    ...(provider?{KNOWLEDGE_S3_PORT:String(s3Port),KNOWLEDGE_S3_MODEL_PREVIEW:env.KNOWLEDGE_S3_MODEL_PREVIEW??'1'}:{})}});
  programs.push({id:'web',essential:true,dir:join(root,'apps/web'),port:webPort,command:[node,'node_modules/vite/bin/vite.js','--host','127.0.0.1'],
    env:{...plain,KNOWLEDGE_API_ORIGIN:'http://127.0.0.1:'+apiPort,KNOWLEDGE_WEB_PORT:String(webPort)}});
  return {provider,notes,programs,address:'http://127.0.0.1:'+webPort};
}
