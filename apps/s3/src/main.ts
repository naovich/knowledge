import { buildS3Service, listenOnLoopback } from './server.ts';

function localPort(): number {
  const raw = process.env.KNOWLEDGE_S3_PORT ?? '4333';
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > 65_535)
    throw new Error('KNOWLEDGE_S3_PORT must be an integer from 1 to 65535.');
  return value;
}

// No model generator or opt-in is read from environment: standalone runtime is mock-only.
const app = buildS3Service();
const address = await listenOnLoopback(app, localPort());
console.log(`Knowledge S3 mock: ${address} (loopback only; not a production generator)`);
