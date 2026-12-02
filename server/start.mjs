import {spawn} from 'node:child_process';

const children=[];
let stopping=false;

function stop(code,signal='SIGTERM'){
 if(stopping)return;
 stopping=true;
 process.exitCode=code;
 for(const child of children)if(child.exitCode===null&&!child.killed)child.kill(signal);
}

function start(script){
 const child=spawn(process.execPath,[script],{env:process.env,stdio:'inherit'});
 children.push(child);
 child.on('error',error=>{
  console.error('Unable to start '+script+': '+error.message);
  stop(1);
 });
 child.on('exit',(code,signal)=>{
  if(stopping)return;
  console.error(script+' exited'+(signal?' from '+signal:' with code '+code)+'. Stopping the local services.');
  stop(code??1);
 });
 return child;
}

async function waitForApi(){
 const url='http://127.0.0.1:'+(process.env.PORT||4080)+'/api/status';
 const deadline=Date.now()+30000;
 while(!stopping&&Date.now()<deadline){
  try{
   const response=await fetch(url,{signal:AbortSignal.timeout(1000)});
   if(response.ok)return true;
  }catch{}
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 if(!stopping){
  console.error('Local API did not become ready; the scheduler was not started.');
  stop(1);
 }
 return false;
}

process.on('SIGINT',()=>stop(0,'SIGINT'));
process.on('SIGTERM',()=>stop(0));

start('server/local.mjs');
if(process.env.JOB_SECRET){
 if(await waitForApi())start('server/runner.mjs');
}
else console.warn('Background sync is disabled: configure JOB_SECRET to run the scheduler.');
