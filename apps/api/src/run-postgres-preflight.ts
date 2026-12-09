import {inspectPostgresFilePreflight} from './postgres-preflight.ts';

const [flag,path,...unused]=process.argv.slice(2);
if(flag!=='--data-dir'||!path||unused.length){
  console.error('Utilisation : pnpm --filter @knowledge/api postgres:preflight --data-dir /chemin/vers/une/copie.');
  process.exitCode=2;
}else{
  try{
    const report=await inspectPostgresFilePreflight(path);
    console.log(JSON.stringify(report,null,2));
    if(!report.readyForScope)process.exitCode=1;
  }catch{
    console.error('Contrôle impossible : indique un dossier fichier privé, existant, non marqué PostgreSQL.');
    process.exitCode=2;
  }
}
