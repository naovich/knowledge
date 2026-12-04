import {createServer} from 'node:http';

/** Synthetic contract verifier: accepts exactly the selected ecology page and never calls a provider. */
export function makeS2BookStub(){
  return createServer(async(req,res)=>{
    const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
    if(req.url!=='/v1/semantic/analyze'||req.method!=='POST'||req.headers['x-execution-mode']!=='mock')
      return send(422,{error:'Unexpected fixture route or execution mode'});
    try{
      const data=[];
      let count=0;
      for await(const part of req){
        count+=part.length;
        if(count>1024*1024)return send(413,{error:'Fixture body too large'});
        data.push(part);
      }
      const {document,options}=JSON.parse(Buffer.concat(data).toString('utf8'));
      const result=bookFixtureReply(document,options);
      return send(result.status,result.body);
    }catch{ return send(400,{error:'Invalid fixture JSON'}); }
  });
}

export function bookFixtureReply(document,options){
  const blocks=document?.blocks;
  if(typeof document?.documentId!=='string'||!document?.fullText?.includes('Second page reference')||
    /astronomy|First page reference/i.test(document.fullText)||!blocks?.length||
    blocks.some(block=>!['b0003','b0004'].includes(block.blockId))||JSON.stringify(options?.outputs)!=='["summary"]')
    return {status:422,body:{error:'Expected only the ecology page and its scoped blocks'}};
  const {unit,value,tolerancePercent}=options.summary.length;
  const targets={words:5,characters:17,source_percent:25};
  if(!Object.hasOwn(targets,unit)||targets[unit]!==value||tolerancePercent!==0)
    return {status:422,body:{error:'Expected user-chosen length relative to this passage'}};
  return {status:200,body:{documentId:document.documentId,
    summary:{text:'Synthèse synthétique du passage.',sourceBlockIds:[blocks[0].blockId,'b9999']},
    processingLimits:[{code:'FIXTURE_PARTIAL',message:'Do not expose provider details.'}]}};
}
