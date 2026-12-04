import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

test('a busy API port aborts browser acceptance before reaching the existing application', async () => {
  let traffic = 0;
  const occupied = createServer((_req,res)=>{traffic++;res.writeHead(200).end('Existing app');});
  occupied.listen(0,'127.0.0.1');
  await once(occupied,'listening');
  try{
    await assert.rejects(promisify(execFile)(process.execPath,['scripts/test-acceptance.mjs'],{
      env:{...process.env,KNOWLEDGE_ACCEPTANCE_MODE:'edge',KNOWLEDGE_TEST_API_PORT:String(occupied.address().port)},
      timeout:12000,
    }),/EADDRINUSE/);
    assert.equal(traffic,0);
  }finally{await new Promise(resolve=>occupied.close(resolve));}
});

test('the regular Vite dev server fails clearly instead of shifting its port', async () => {
  const occupied = createServer((_req,res)=>res.writeHead(200).end('Existing app'));
  occupied.listen(0,'127.0.0.1');
  await once(occupied,'listening');
  try {
    await assert.rejects(promisify(execFile)(process.execPath,['node_modules/vite/bin/vite.js'],{
      cwd:'apps/web',env:{...process.env,KNOWLEDGE_WEB_PORT:String(occupied.address().port)},timeout:12000,
    }),/Port .* is already in use/i);
  } finally { await new Promise(resolve=>occupied.close(resolve)); }
});
