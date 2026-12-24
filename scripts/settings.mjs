import {existsSync} from 'node:fs';
import {join} from 'node:path';

/** Reads the .env file at the root of the project, if there is one. What the terminal already sets wins. */
export function loadSettings(root){
  const file=join(root,'.env');
  // Empty means « not set », in the terminal (where it would hide the .env line) as in .env itself.
  dropEmpty();
  if(existsSync(file))process.loadEnvFile(file);
  dropEmpty();
}
function dropEmpty(){
  for(const name of Object.keys(process.env))
    if(/^(KNOWLEDGE_|LLM_)|_API_KEY$/u.test(name)&&!process.env[name]?.trim())delete process.env[name];
}
