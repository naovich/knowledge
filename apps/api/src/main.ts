import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { makeApi } from './server.ts';

function port(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error(name + ' doit être un port TCP valide.');
  return value;
}

const dataDir = process.env.KNOWLEDGE_DATA_DIR
  ? resolve(process.env.KNOWLEDGE_DATA_DIR)
  : fileURLToPath(new URL('../../../.knowledge-data', import.meta.url));
const portNumber = port('KNOWLEDGE_API_PORT', 4320);
const s1Port = port('KNOWLEDGE_S1_PORT', 4331);
const webPort = port('KNOWLEDGE_WEB_PORT', 5173);
const s2Port = process.env.KNOWLEDGE_S2_PORT === undefined ? undefined : port('KNOWLEDGE_S2_PORT', 4332);
const s2Mode = process.env.KNOWLEDGE_S2_MODE ?? 'mock';
if (s2Mode !== 'mock' && s2Mode !== 'llm') throw new Error('KNOWLEDGE_S2_MODE doit valoir mock ou llm.');
if (s2Port !== undefined && [portNumber, s1Port, webPort].includes(s2Port))
  throw new Error('Choisis un port S2 distinct du port API, S1 et web.');
if (portNumber === s1Port || portNumber === webPort) throw new Error('Choisis des ports API, S1 et web différents.');
const server = await makeApi({ dataDir, s1Port, webPort, s2Port, s2Mode });
server.listen(portNumber, '127.0.0.1', () => {
  console.log('Knowledge API : http://127.0.0.1:' + portNumber + ' (local uniquement)');
});
