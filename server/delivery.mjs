async function botApi(e,action,body,token=e.TELEGRAM_BOT_TOKEN){
 const res=await fetch('https://api.telegram.org/bot'+token+'/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!res.ok)throw Error('Telegram returned HTTP '+res.status);const r=await res.json();if(!r.ok)throw Error('Telegram rejected this request.');return r.result;
}
async function deliver(e,org){
 const [job]=await admin(e,'rpc/claim_delivery',{method:'POST',body:{org_id:org}});if(!job)return;
 const path='notification_deliveries?id=eq.'+job.id+'&lease=eq.'+job.lease;
 try{
 const [n]=await admin(e,'notification_events?id=eq.'+job.event_id),body=n.title+'\n'+(n.detail||'');
 if(job.channel==='telegram'){
 const [r]=await admin(e,'connector_secrets?organization_id=eq.'+n.organization_id+'&provider=eq.telegram');if(!r)throw Error('Telegram is disconnected.');
 const {chat,token}=await crypt(e,r.ciphertext,true);await botApi(e,'sendMessage',{chat_id:chat,text:body},token);
 }else{
 const token=await tokenFor(e,n.organization_id,'gmail');const [r]=await admin(e,'integrations?organization_id=eq.'+n.organization_id+'&provider=eq.gmail');
 if(!r||/[\r\n]/.test(r.account))throw Error('Gmail recipient unavailable.');
 const raw=b64(enc.encode('To: '+r.account+'\r\nSubject: DevOps Intelligence notification\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n'+body));
 await providerFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({raw})});
 }
 await admin(e,path,{method:'PATCH',body:{state:'sent',lease:null,last_error:null}});
 }catch(err){await admin(e,path,{method:'PATCH',body:{state:job.tries>=5?'failed':'queued',lease:null,last_error:err.message.slice(0,200),available_at:new Date(Date.now()+60000*2**job.tries).toISOString()}});}
}

