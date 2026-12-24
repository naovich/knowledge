// pnpm backup [fichier]    writes everything Knowledge knows into one file
// pnpm restore <fichier>   puts a backup back; the replaced data is kept beside it
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {backupName,BackupError,portAnswers,restoreBackup,writeBackup} from '../apps/api/src/backup.ts';
import {loadSettings} from './settings.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
loadSettings(root);
const [command,file]=process.argv.slice(2);
const from=process.env.INIT_CWD??process.cwd();
const dataDir=resolve(root,process.env.KNOWLEDGE_DATA_DIR?.trim()||'.knowledge-data');
try{
  if(command==='backup'){
    const target=resolve(from,file??join(root,backupName()));
    await writeBackup(dataDir,target);
    console.log('Sauvegarde écrite : '+target);
  }else if(command==='restore'&&file){
    if(await portAnswers(Number(process.env.KNOWLEDGE_API_PORT??4320)))
      throw new BackupError('Knowledge est en cours d’exécution. Arrête-le avant de restaurer une sauvegarde.');
    const kept=await restoreBackup(resolve(from,file),dataDir);
    console.log('Sauvegarde restaurée dans '+dataDir+(kept?'\nLes données remplacées sont gardées dans '+kept:''));
  }else{
    throw new BackupError('Utilise « pnpm backup [fichier] » ou « pnpm restore <fichier> ».');
  }
}catch(error){
  console.error(error instanceof BackupError?error.message:error);
  process.exitCode=1;
}
