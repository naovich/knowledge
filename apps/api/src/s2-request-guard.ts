import { performance } from 'node:perf_hooks';
import { ApiError } from './model.ts';
import type { S2Mode } from './s2-transport.ts';

export class S2TemporarilyLimited extends ApiError {
  readonly retryAfterSeconds:number;
  constructor(retryAfterSeconds:number){
    super(429,'S2_TEMPORARILY_LIMITED','L’analyse IA est temporairement limitée. Patiente un instant puis réessaie. Tes résultats restent disponibles.');
    this.retryAfterSeconds=retryAfterSeconds;
  }
}
export type S2RequestGuard=(mode:S2Mode)=>void;

const windowMs=30_000;
const maxStarts=6;

/** Instance shared by the explicit S2 entry points; no per-user or per-source state. */
export function makeS2RequestGuard(now:()=>number=()=>performance.now()):S2RequestGuard{
  const starts:number[]=[];
  return mode=>{
    if(mode!=='llm')return;
    const time=now();
    while(starts.length&&time-starts[0]!>=windowMs)starts.shift();
    if(starts.length===maxStarts)
      throw new S2TemporarilyLimited(Math.max(1,Math.ceil((starts[0]!+windowMs-time)/1000)));
    // Count actual attempts, even if the model times out or returns an error. Rejections never extend the wait.
    starts.push(time);
  };
}
