import http from 'node:http';
import worker from '../dist/server/index.js';
import {openDatabase} from './local-database.mjs';
const database=openDatabase(process.env.DATABASE_FILE||'data/workspace.sqlite');
const env={...process.env,DB:database};
const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||4080);
const origin=process.env.APP_ORIGIN||process.env.RENDER_EXTERNAL_URL||'http://'+host+':'+port;
const server=http.createServer(async(req,res)=>{
 try{
 let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>2100000){res.writeHead(413).end();return;}chunks.push(chunk);}
 const request=new Request(new URL(req.url,origin),{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)});
 const response=await worker.fetch(request,env,{waitUntil:p=>p.catch(()=>{})});res.statusCode=response.status;
 for(const [k,v] of response.headers)if(k!=='set-cookie')res.setHeader(k,v);
 if(response.headers.getSetCookie().length)res.setHeader('set-cookie',response.headers.getSetCookie());
 res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500).end('Request failed');}
});
server.listen(port,host,()=>console.log('Listening on '+origin));
process.on('SIGTERM',()=>server.close());

