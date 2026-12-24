import assert from 'node:assert/strict';
import test from 'node:test';
import {launchPlan} from '../scripts/launch-plan.mjs';

const all=()=>true;
const program=(plan,id)=>plan.programs.find(item=>item.id===id);

test('one AI key is enough to switch everything on, and only the programs that use it receive it',()=>{
  const plan=launchPlan({PATH:'/bin',DEEPSEEK_API_KEY:'cle',TAVILY_API_KEY:'web'},'/w/knowledge',all);
  assert.deepEqual(plan.programs.map(item=>item.id),['s1','s2','s4','s3','api','web']);
  assert.deepEqual(plan.notes,[]);
  assert.equal(plan.provider,'deepseek');
  for(const id of ['s1','s2','s3','s4'])assert.equal(program(plan,id).env.DEEPSEEK_API_KEY,'cle');
  for(const id of ['api','web'])assert.equal(Object.keys(program(plan,id).env).some(name=>name.endsWith('_API_KEY')),false);
  assert.equal(program(plan,'s2').env.LLM_MODEL,'');
  const {env}=program(plan,'api');
  assert.equal(env.KNOWLEDGE_S2_MODE,'llm');assert.equal(env.KNOWLEDGE_S4_MODE,'llm');
  assert.equal(env.KNOWLEDGE_S3_PORT,'4333');assert.equal(env.KNOWLEDGE_S3_TUTOR_MODEL,'1');
  assert.equal(env.KNOWLEDGE_DATA_DIR,'/w/knowledge/.knowledge-data');
  assert.equal(program(plan,'s1').dir,'/w/s1-document-preparation-api');
});

test('without a key or a neighbouring service the application still starts and says what is missing',()=>{
  const plan=launchPlan({KNOWLEDGE_S3_PORT:'4333',KNOWLEDGE_S3_TUTOR_MODEL:'1'},'/w/knowledge',path=>!path.includes('s2-'));
  assert.deepEqual(plan.programs.map(item=>item.id),['s1','api','web']);
  assert.equal(program(plan,'api').env.KNOWLEDGE_S2_MODE,'off');
  assert.equal(program(plan,'api').env.KNOWLEDGE_S3_PORT,undefined);
  assert.equal(program(plan,'api').env.KNOWLEDGE_S3_TUTOR_MODEL,undefined);
  assert.equal(plan.notes.length,3);
});

test('choices made in the settings win, and a wrong one is explained',()=>{
  const plan=launchPlan({OPENAI_API_KEY:'a',XAI_API_KEY:'b',LLM_PROVIDER:'grok',KNOWLEDGE_S3_TUTOR_MODEL:'0',KNOWLEDGE_S1_DIR:'/ailleurs',KNOWLEDGE_WEB_PORT:'5200'},'/w/knowledge',all);
  assert.equal(plan.provider,'grok');
  assert.equal(program(plan,'api').env.KNOWLEDGE_S3_TUTOR_MODEL,'0');
  assert.equal(program(plan,'s1').dir,'/ailleurs');
  assert.equal(plan.address,'http://127.0.0.1:5200');
  assert.throws(()=>launchPlan({LLM_PROVIDER:'mistral'},'/w',all),/LLM_PROVIDER/u);
  assert.throws(()=>launchPlan({LLM_PROVIDER:'openai'},'/w',all),/OPENAI_API_KEY est vide/u);
  assert.throws(()=>launchPlan({KNOWLEDGE_STORAGE_DRIVER:'postgres'},'/w',all),/KNOWLEDGE_DATA_DIR/u);
  assert.throws(()=>launchPlan({KNOWLEDGE_API_PORT:'x'},'/w',all),/KNOWLEDGE_API_PORT/u);
});
