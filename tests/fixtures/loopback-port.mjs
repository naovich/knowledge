import {createServer} from 'node:net';

// Vite treats a configured 0 as its default port. Select an explicit loopback
// port first and keep strictPort enabled so no server silently changes ports.
export function allocateLoopbackPort(){
  return new Promise((resolve,reject)=>{
    const socket=createServer();
    socket.once('error',reject);
    socket.listen(0,'127.0.0.1',()=>{
      const address=socket.address(),port=typeof address==='object'&&address?.port;
      socket.close(error=>{
        if(error)reject(error);
        else if(!Number.isInteger(port)||port<1)reject(new Error('No loopback test port assigned.'));
        else resolve(port);
      });
    });
  });
}
