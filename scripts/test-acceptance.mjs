import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeApi } from '../apps/api/src/server.ts';
import { makeS1Stub } from '../tests/fixtures/s1-stub.mjs';
import { makeS2Stub } from '../tests/fixtures/s2-stub.mjs';
import { allocateLoopbackPort } from '../tests/fixtures/loopback-port.mjs';

const project=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(pathToFileURL(join(project,'apps/web/package.json')));
const {createServer:createVite}=await import(pathToFileURL(require.resolve('vite')).href);
const host='127.0.0.1';
const mode=process.env.KNOWLEDGE_ACCEPTANCE_MODE??'edge';
if(!['edge','native'].includes(mode))throw Error('Use edge or native acceptance mode.');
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
let stub,s2,api,web,runner;
try{
 let s1Port=port(process.env.KNOWLEDGE_TEST_S1_PORT,mode==='native'?4331:0);
 if(mode==='edge'){stub=makeS1Stub();s1Port=await listen(stub,s1Port);}
 else if(!s1Port)throw Error('Native mode needs the port of an existing local S1 server.');
 s2=makeS2Stub();
 const s2Port=await listen(s2,0);
 const opts={dataDir:temp,s1Port,s2Port,s2Mode:'mock',webPort:0};
 api=await makeApi(opts);
 const apiPort=await listen(api,port(process.env.KNOWLEDGE_TEST_API_PORT,0));
 web=await createVite({
   root:join(project,'apps/web'),
   configFile:join(project,'apps/web/vite.config.ts'),
   server:{host,port:port(process.env.KNOWLEDGE_TEST_WEB_PORT,0)||await allocateLoopbackPort(),strictPort:true,
     proxy:{'/api':{target:'http://'+host+':'+apiPort,changeOrigin:true}}},
 });
 await web.listen();
 const webPort=web.httpServer.address().port;
 opts.webPort=webPort;
 const env={...process.env,KNOWLEDGE_DISPOSABLE_ACCEPTANCE:'1',KNOWLEDGE_ORIGIN:'http://'+host+':'+webPort,KNOWLEDGE_API_ORIGIN:'http://'+host+':'+apiPort,KNOWLEDGE_ACCEPTANCE_MODE:mode,KNOWLEDGE_TEST_READER_LINK:'1',KNOWLEDGE_TEST_BOOK_NATIVE:mode==='native'?'1':'0',KNOWLEDGE_TEST_BOOK_SUMMARY:mode==='edge'?'1':'0',KNOWLEDGE_TEST_BOOK_NOTION:mode==='edge'?'1':'0',KNOWLEDGE_TEST_MANUAL_STUDY:'1',KNOWLEDGE_TEST_BOOK_CRITICAL_NOTES:'1',KNOWLEDGE_TEST_BOOK_PASSAGE_FEEDBACK:mode==='edge'?'1':'0'};
 const selection=process.env.KNOWLEDGE_ACCEPTANCE_SCENARIO??'all';
 const isolatedScenarios=new Map([['dashboard','tests/dashboard.mjs'],['review-postpone','tests/review-postpone.mjs'],['critical-annotations','tests/critical-annotations-web.mjs'],['book-origin','tests/book-origin-web.mjs'],['review-tree','tests/library-tree-reviews.mjs'],['prerequisite-path','tests/prerequisite-path-web.mjs'],['data-export','tests/data-export-web.mjs'],['summary-feedback','tests/summary-feedback.mjs'],['summary-source-references','tests/summary-source-references.mjs'],['concept-analysis-feedback','tests/concept-analysis-feedback.mjs'],['move-preview','tests/library-move-preview-web.mjs'],['archive-preview','tests/library-archive-preview-web.mjs'],['attachment-provenance','tests/source-attachment-provenance.mjs'],['manual-book-study','tests/book-manual-study.mjs'],['exam-review','tests/exam-review-web.mjs'],['maintenance-review','tests/maintenance-review-web.mjs'],['review-response','tests/review-response-web.mjs'],['book-critical-notes','tests/book-critical-notes.mjs'],['book-passage-feedback','tests/book-passage-feedback.mjs'],['notion-reorder','tests/notion-reorder-web.mjs'],['domain-course-order','tests/domain-course-order-web.mjs'],['course-structure-transfer','tests/course-structure-transfer-web.mjs'],['course-structure-transfer-safety','tests/course-structure-transfer-safety-web.mjs']]);
 if(selection!=='all'&&!isolatedScenarios.has(selection))throw Error('Unknown Knowledge acceptance scenario.');
 const scenarios=[selection==='all'?'tests/acceptance.mjs':isolatedScenarios.get(selection)];
 if(selection==='all'&&process.env.KNOWLEDGE_ACCEPTANCE_EXTENDED!=='0')scenarios.push('tests/text-domains.mjs','tests/course-structure.mjs','tests/notions.mjs','tests/tags.mjs','tests/notion-links.mjs','tests/tag-filter.mjs','tests/tag-merge.mjs','tests/source-attachments.mjs','tests/source-attachment-provenance.mjs','tests/workspace.mjs','tests/library-tree.mjs','tests/course-reader.mjs','tests/learning-activity.mjs','tests/study-notes.mjs','tests/summary.mjs','tests/summary-source-references.mjs','tests/study-card.mjs','tests/media-web.mjs','tests/concept-candidates-web.mjs','tests/concept-analysis-feedback.mjs','tests/book-reader.mjs','tests/course-mind-map.mjs','tests/typed-relations-web.mjs','tests/prerequisites-web.mjs','tests/typed-graph.mjs','tests/graph-create-node-web.mjs','tests/graph-evidence.mjs','tests/notion-reading-evidence.mjs','tests/study-reviews.mjs','tests/activity-history-web.mjs','tests/data-export-web.mjs','tests/critical-annotations-web.mjs','tests/book-origin-web.mjs','tests/prerequisite-path-web.mjs','tests/summary-feedback.mjs','tests/library-move-preview-web.mjs','tests/library-archive-preview-web.mjs','tests/book-manual-study.mjs','tests/exam-review-web.mjs','tests/maintenance-review-web.mjs','tests/review-response-web.mjs','tests/book-critical-notes.mjs','tests/notion-reorder-web.mjs','tests/domain-course-order-web.mjs','tests/course-structure-transfer-web.mjs','tests/course-structure-transfer-safety-web.mjs');
 if(mode==='native'&&selection==='all'&&process.env.KNOWLEDGE_ACCEPTANCE_EXTENDED!=='0')scenarios.push('tests/image-web.mjs');
 if(mode==='edge'&&selection==='all'&&process.env.KNOWLEDGE_ACCEPTANCE_EXTENDED!=='0')scenarios.push('tests/book-passage-summary.mjs','tests/book-notion.mjs','tests/book-critical-note-history.mjs','tests/book-data-export-web.mjs','tests/book-passage-feedback.mjs');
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
 await rm(temp,{recursive:true,force:true});
}
