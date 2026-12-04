import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig(({mode})=>{
  const env=loadEnv(mode,process.cwd(),'KNOWLEDGE_');
  const rawApi=process.env.KNOWLEDGE_API_ORIGIN??env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320';
  const api=new URL(rawApi);
  if(api.protocol!=='http:'||api.hostname!=='127.0.0.1'||!api.port||api.href!==api.origin+'/')
    throw new Error('KNOWLEDGE_API_ORIGIN doit être une origine HTTP locale 127.0.0.1 avec un port.');
  const port=Number(process.env.KNOWLEDGE_WEB_PORT??env.KNOWLEDGE_WEB_PORT??5173);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Port Knowledge web invalide.');
  return {
    plugins:[react(),tailwind()],
    server:{host:'127.0.0.1',port,strictPort:true,proxy:{'/api':{target:api.origin,changeOrigin:true}}},
  };
});
