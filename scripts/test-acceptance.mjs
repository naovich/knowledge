import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeApi } from '../apps/api/src/server.ts';
import { makeS1Stub } from '../tests/fixtures/s1-stub.mjs';
import { makeS2Stub } from '../tests/fixtures/s2-stub.mjs';
import { DeterministicMockLearningPlanGenerator } from '../apps/s3/src/mock-generator.ts';
import { buildS3Service } from '../apps/s3/src/server.ts';

const project=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(pathToFileURL(join(project,'apps/web/package.json')));
const {createServer:createVite}=await import(pathToFileURL(require.resolve('vite')).href);
const host='127.0.0.1';
const mode=process.env.KNOWLEDGE_ACCEPTANCE_MODE??'edge';
const s2Mode=process.env.KNOWLEDGE_TEST_S2_MODE??'mock';
if(!['mock','llm'].includes(s2Mode))throw Error('Use mock or llm fixture mode.');
if(!['edge','native'].includes(mode))throw Error('Use edge or native acceptance mode.');
if(mode==='native'&&process.env.KNOWLEDGE_ACCEPTANCE_S2_ONLY==='1')throw Error('S2 fixture scenarios require edge mode (simulated S1).');
const port=(raw,fallback)=>{
 const value=raw===undefined?fallback:Number(raw);
 if(!Number.isInteger(value)||value<0||value>65535)throw Error('Invalid loopback test port.');
 return value;
};
function listen(server,n){
 return new Promise((ok,fail)=>{
  function done(){server.off('error',fail);ok(server.address().port);}
  server.once('error',fail);
  server.listen(n,host,done);
 });
}
async function close(server){
 if(!server?.listening)return;
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
const temp=await mkdtemp(join(tmpdir(),'knowledge-browser-'));
let stub,s2,s3,api,web,runner;
try{
 let s1Port=port(process.env.KNOWLEDGE_TEST_S1_PORT,mode==='native'?4331:0);
 if(mode==='edge'){stub=makeS1Stub();s1Port=await listen(stub,s1Port);}
 else if(!s1Port)throw Error('Native mode needs the port of an existing local S1 server.');
 s2=makeS2Stub({executionMode:s2Mode});
 const s2Port=await listen(s2,0);
 s3=buildS3Service(new DeterministicMockLearningPlanGenerator());
 const s3Address=await s3.listen({host,port:0});
 const s3Port=Number(new URL(s3Address).port);
 const opts={dataDir:temp,s1Port,s2Port,s2Mode,s3Port,webPort:0};
 api=await makeApi(opts);
 const apiPort=await listen(api,port(process.env.KNOWLEDGE_TEST_API_PORT,0));
 web=await createVite({
   root:join(project,'apps/web'),
   configFile:join(project,'apps/web/vite.config.ts'),
   server:{host,port:port(process.env.KNOWLEDGE_TEST_WEB_PORT,0),strictPort:true,
     proxy:{'/api':{target:'http://'+host+':'+apiPort,changeOrigin:true}}},
 });
 await web.listen();
 const webPort=web.httpServer.address().port;
 opts.webPort=webPort;
 const env={...process.env,KNOWLEDGE_ORIGIN:'http://'+host+':'+webPort,KNOWLEDGE_API_ORIGIN:'http://'+host+':'+apiPort,KNOWLEDGE_ACCEPTANCE_MODE:mode};
 // The edge S2/extended suite requires deliberate S1 fixture generations that a native
 // extractor cannot return from a byte-identical source. Real S1 covers PDF and Word.
 const scenarios=mode==='native' ? ['tests/acceptance.mjs'] : process.env.KNOWLEDGE_ACCEPTANCE_S2_ONLY==='1'
   ? ['tests/s2-semantic.mjs'] : ['tests/acceptance.mjs','tests/s2-semantic.mjs'];
 if(mode==='edge'&&process.env.KNOWLEDGE_ACCEPTANCE_S2_ONLY!=='1'&&process.env.KNOWLEDGE_ACCEPTANCE_EXTENDED!=='0')scenarios.push('tests/text-domains.mjs','tests/course-structure.mjs','tests/course-plan.mjs','tests/topic-plan.mjs','tests/notions.mjs','tests/tags.mjs','tests/notion-links.mjs','tests/source-attachments.mjs');
 if(process.env.KNOWLEDGE_ACCEPTANCE_IMAGE_ONLY==='1'){
   if(['KNOWLEDGE_ACCEPTANCE_S2_ONLY','KNOWLEDGE_ACCEPTANCE_SOURCE_ATTACHMENTS_ONLY','KNOWLEDGE_ACCEPTANCE_TOPIC_PLAN_ONLY']
     .some(flag=>process.env[flag]==='1'))throw Error('Choose a single targeted acceptance scenario.');
   scenarios.splice(0,scenarios.length,'tests/acceptance.mjs');
 }
 if(process.env.KNOWLEDGE_ACCEPTANCE_SOURCE_ATTACHMENTS_ONLY==='1'){
   if(process.env.KNOWLEDGE_ACCEPTANCE_S2_ONLY==='1')throw Error('Choose a single targeted acceptance scenario.');
   scenarios.splice(0,scenarios.length,'tests/source-attachments.mjs');
 }
 if(process.env.KNOWLEDGE_ACCEPTANCE_TOPIC_PLAN_ONLY==='1'){
   if(process.env.KNOWLEDGE_ACCEPTANCE_S2_ONLY==='1'||process.env.KNOWLEDGE_ACCEPTANCE_SOURCE_ATTACHMENTS_ONLY==='1')
     throw Error('Choose a single targeted acceptance scenario.');
   scenarios.splice(0,scenarios.length,'tests/topic-plan.mjs');
 }
 for(const scenario of scenarios){
   runner=spawn(process.execPath,[join(project,scenario)],{cwd:project,stdio:'inherit',env});
   const status=await new Promise((ok,fail)=>{runner.once('error',fail);runner.once('exit',code=>ok(code));});
   if(status!==0){process.exitCode=Number.isInteger(status)?status:1;break;}
 }
}finally{
 if(runner&&runner.exitCode===null&&runner.signalCode===null)runner.kill();
 await web?.close();
 await close(api);
 await close(stub);
 await close(s2);
 await s3?.close();
 await rm(temp,{recursive:true,force:true});
}
