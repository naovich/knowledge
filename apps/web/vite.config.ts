import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig(({mode})=>{
  const env=loadEnv(mode,process.cwd(),'KNOWLEDGE_');
  return {
    plugins:[react(),tailwind()],
    server:{proxy:{'/api':{target:process.env.KNOWLEDGE_API_ORIGIN??env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320',changeOrigin:true}}},
  };
});
