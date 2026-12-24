// pnpm start: runs Knowledge and the services found beside it, until Ctrl+C.
import {spawn} from 'node:child_process';
import {closeSync,existsSync,mkdirSync,openSync,readdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {portAnswers} from '../apps/api/src/backup.ts';
import {launchPlan} from './launch-plan.mjs';
import {loadSettings} from './settings.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const logs=join(root,'.knowledge-logs');
const running=[];
let stopping=false;

const changedAt=path=>existsSync(path)?statSync(path).mtimeMs:0;
const newestIn=dir=>readdirSync(dir,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile())
  .reduce((latest,entry)=>Math.max(latest,changedAt(join(entry.parentPath,entry.name))),0);

// Installing needs neither the AI keys nor the settings pnpm hands down to its own scripts.
const installEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([name])=>!/_API_KEY$|^npm_/iu.test(name)));
function run(command,args,cwd){
  return new Promise((done,fail)=>{
    const child=spawn(command,args,{cwd,stdio:'inherit',env:installEnv()});
    child.once('error',fail).once('close',code=>code===0?done():fail(new Error(command+' '+args.join(' ')+' a échoué dans '+cwd+'.')));
  });
}
/** Installs and builds a service the first time, then again whenever its code changed. */
async function prepare({id,dir}){
  if(changedAt(join(dir,'node_modules/.package-lock.json'))<changedAt(join(dir,'package-lock.json'))){
    console.log(id.toUpperCase()+' : installation…');
    await run('npm',['ci','--no-audit','--no-fund'],dir);
  }
  // Marked only once the build has succeeded: an interrupted one can leave files that look complete.
  const built=join(dir,'dist/.knowledge-start');
  if(changedAt(built)<newestIn(join(dir,'src'))){
    console.log(id.toUpperCase()+' : construction…');
    rmSync(built,{force:true});
    await run('npm',['run','build'],dir);
    writeFileSync(built,'');
  }
}
function stop(code){
  if(stopping)return;
  stopping=true;process.exitCode=code;
  for(const {child} of running)child.kill('SIGTERM');
  // A program that ignores the request does not keep the terminal busy.
  setTimeout(()=>{for(const {child} of running)child.kill('SIGKILL');},5000).unref();
}
function launch(program){
  const log=join(logs,program.id+'.log'),out=openSync(log,'w',0o600);
  const child=spawn(program.command[0],program.command.slice(1),{cwd:program.dir,env:program.env,stdio:['ignore',out,out]});
  closeSync(out);
  const state={child,ended:false};
  running.push(state);
  child.once('error',()=>{state.ended=true;}).once('close',()=>{
    state.ended=true;
    if(stopping)return;
    console.error('\n'+program.id.toUpperCase()+' s’est arrêté. Dernières lignes de '+log+' :\n'+readFileSync(log,'utf8').trim().split('\n').slice(-12).join('\n'));
    if(program.essential)stop(1);
  });
  return state;
}
async function ready(program,state){
  for(let attempt=0;attempt<120&&!state.ended&&!stopping;attempt++){
    if(await portAnswers(program.port))return true;
    await new Promise(next=>setTimeout(next,500));
  }
  return false;
}

try{
  loadSettings(root);
  const plan=launchPlan(process.env,root,existsSync);
  for(const {id,port} of plan.programs)
    if(await portAnswers(port))throw new Error('Le port '+port+' ('+id.toUpperCase()+') est déjà utilisé. Knowledge tourne peut-être déjà.');
  for(const program of plan.programs)if(program.build)await prepare(program);
  mkdirSync(logs,{recursive:true,mode:0o700});
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.on(signal,()=>stop(0));
  const started=plan.programs.map(program=>[program,launch(program)]);
  const late=[];
  for(const [program,state] of started)if(!await ready(program,state))late.push(program);
  if(!stopping){
    if(late.some(program=>program.essential)){console.error('Knowledge n’a pas démarré. Regarde '+logs+'.');stop(1);}
    else{
      console.log('\nKnowledge est prêt : '+plan.address+(plan.provider?'\nIA : '+plan.provider+(process.env.LLM_MODEL?' ('+process.env.LLM_MODEL+')':''):''));
      for(const program of late)console.log('Attention : '+program.id.toUpperCase()+' ne répond pas.');
      for(const note of plan.notes)console.log('À savoir : '+note);
      console.log('Journaux : '+logs+'\nCtrl+C pour tout arrêter.');
    }
  }
}catch(error){console.error(error instanceof Error?error.message:error);stop(1);}
