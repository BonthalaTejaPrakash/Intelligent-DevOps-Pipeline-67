const url=process.env.TICK_URL||'http://127.0.0.1:4080/api/jobs/tick';
if(!process.env.JOB_SECRET)throw Error('Configure JOB_SECRET.');
let running=true;process.on('SIGTERM',()=>running=false);
while(running){
 let delay=15000;
 try{const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+process.env.JOB_SECRET},signal:AbortSignal.timeout(90000)});if(!response.ok)console.error('Queue tick HTTP',response.status);else if((await response.json()).processed)delay=1000;}
 catch{console.error('Queue tick unavailable');}
 if(running)await new Promise(resolve=>setTimeout(resolve,delay));
}

