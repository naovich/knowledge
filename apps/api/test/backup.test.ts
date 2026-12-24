import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readdir,readFile,rm,stat,symlink,utimes,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test,{type TestContext} from 'node:test';
import {backupName,BackupError,removeAbandonedBackups,restoreBackup,writeBackup} from '../src/backup.ts';
import {buildApi} from '../src/server.ts';

async function folder(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'knowledge-backup-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
async function data(root:string,name='data',note='Première note'){
  const dir=join(root,name);
  await mkdir(join(dir,'domains'),{recursive:true,mode:0o700});
  await mkdir(join(dir,'learning-notes'),{mode:0o700});
  await writeFile(join(dir,'domains','index.json'),'[]',{mode:0o600});
  await writeFile(join(dir,'learning-notes','note.json'),note,{mode:0o600});
  return dir;
}

test('a backup is private and puts back every file, keeping the replaced data',async t=>{
  const root=await folder(t),dir=await data(root),archive=join(root,'copie.tar.gz');
  await writeBackup(dir,archive);
  assert.equal((await stat(archive)).mode&0o777,0o600);
  await assert.rejects(writeBackup(dir,archive),BackupError);
  await writeFile(join(dir,'learning-notes','note.json'),'Changée depuis');
  const kept=await restoreBackup(archive,dir);
  assert.equal(await readFile(join(dir,'learning-notes','note.json'),'utf8'),'Première note');
  assert.equal(await readFile(join(kept!,'learning-notes','note.json'),'utf8'),'Changée depuis');
  assert.equal((await stat(dir)).mode&0o777,0o700);
  assert.equal((await stat(join(dir,'learning-notes','note.json'))).mode&0o777,0o600);
  // On a new computer there is nothing to keep.
  assert.equal(await restoreBackup(archive,join(root,'neuf')),null);
  assert.deepEqual((await readdir(join(root,'neuf'))).sort(),['domains','learning-notes']);
  assert.equal((await readdir(root)).some(name=>name.includes('.restauration-')),false);
});

test('a file that is not a Knowledge backup changes nothing',async t=>{
  const root=await folder(t),dir=await data(root),other=join(root,'autre'),before=(await readdir(root)).length;
  const refused=async(archive:string)=>{
    await assert.rejects(restoreBackup(archive,dir),BackupError);
    assert.equal(await readFile(join(dir,'learning-notes','note.json'),'utf8'),'Première note');
  };
  await refused(join(root,'absent.tar.gz'));
  await writeFile(join(root,'texte.tar.gz'),'pas une archive');
  await refused(join(root,'texte.tar.gz'));
  await mkdir(other);await writeFile(join(other,'photo.txt'),'x');
  execFileSync('tar',['-czf',join(root,'photos.tar.gz'),'-C',other,'.']);
  await refused(join(root,'photos.tar.gz'));
  await mkdir(join(other,'domains'));await symlink('/etc',join(other,'domains','lien'));
  execFileSync('tar',['-czf',join(root,'lien.tar.gz'),'-C',other,'.']);
  await refused(join(root,'lien.tar.gz'));
  execFileSync('tar',['-czPf',join(root,'dehors.tar.gz'),'-C',other,'../data/domains/index.json','domains']);
  await refused(join(root,'dehors.tar.gz'));
  assert.equal((await readdir(root)).length,before+5);
});

test('a backup waits for the writes in progress, and an archive left by a stopped program is removed',async t=>{
  const root=await folder(t),dir=await data(root),archive=join(root,'copie.tar.gz');
  let writes=0;
  const timer=setInterval(()=>{if(writes<40)void writeFile(join(dir,'domains','n'+writes++),'x');else clearInterval(timer);},5);
  t.after(()=>clearInterval(timer));
  await writeBackup(dir,archive);
  const names=execFileSync('tar',['-tzf',archive],{encoding:'utf8'}).split('\n').filter(name=>/\/n\d+$/u.test(name));
  // One moment of the folder: everything written before it, nothing written after.
  assert.deepEqual(new Set(names),new Set(names.map((_,index)=>'./domains/n'+index)));
  const old=await mkdtemp(join(tmpdir(),'knowledge-sauvegarde-')),recent=await mkdtemp(join(tmpdir(),'knowledge-sauvegarde-'));
  t.after(()=>rm(recent,{recursive:true,force:true}));
  await utimes(old,new Date(0),new Date(0));
  await removeAbandonedBackups();
  await assert.rejects(stat(old));
  await stat(recent);
});

test('PostgreSQL data is refused with the right tool to use',async t=>{
  const root=await folder(t),dir=await data(root);
  await mkdir(join(dir,'.knowledge-postgres'));
  await assert.rejects(writeBackup(dir,join(root,'x.tar.gz')),/pg_dump/u);
});

test('the API sends the backup as a file and leaves no copy behind',async t=>{
  const root=await folder(t),app=await buildApi({dataDir:join(root,'data'),s1Port:1,webPort:5173});
  await app.ready();t.after(()=>app.close());
  const headers={host:'127.0.0.1:undefined'};
  const temporary=async()=>(await readdir(tmpdir())).filter(name=>name.startsWith('knowledge-sauvegarde-')).length;
  const before=await temporary();
  const answer=await app.inject({method:'GET',url:'/api/backup',headers});
  assert.equal(answer.statusCode,200);
  assert.match(String(answer.headers['content-disposition']),/^attachment; filename="knowledge-sauvegarde-[\dh-]+\.tar\.gz"$/u);
  await writeFile(join(root,'recu.tar.gz'),answer.rawPayload);
  assert.match(execFileSync('tar',['-tzf',join(root,'recu.tar.gz')],{encoding:'utf8'}),/domains/u);
  assert.equal(await temporary(),before);
  assert.equal((await app.inject({method:'GET',url:'/api/backup',headers:{...headers,'sec-fetch-site':'cross-site'}})).statusCode,403);
  assert.equal(backupName(new Date('2026-12-24T20:05:00Z')),'knowledge-sauvegarde-2026-12-24-20h05.tar.gz');
});
