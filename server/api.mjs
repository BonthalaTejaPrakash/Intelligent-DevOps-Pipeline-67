import {providers,providerFetch,credentials,discover,fetchRuns} from './providers.mjs';
import {guidedNames,jenkinsRepos,jenkinsRuns,jenkinsLog,validateGuided,limitedText} from './guided.mjs';
const enc=new TextEncoder(),dec=new TextDecoder(),b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const bytes=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const cookie=(n,v,age)=>'__Host-di-'+n+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
const idPattern=/^[a-f0-9-]{36}$/i;
function fail(status,message){throw Object.assign(Error(message),{status});}
function requireConfig(e,keys){if(keys.some(k=>!e[k]))fail(503,'Deployment setup required: '+keys.filter(k=>!e[k]).join(', '));}
async function crypt(env,value,open=false){
 requireConfig(env,['CONNECTOR_ENCRYPTION_KEY']);
 const key=await crypto.subtle.importKey('raw',bytes(env.CONNECTOR_ENCRYPTION_KEY),'AES-GCM',false,['encrypt','decrypt']);
 if(open){const [iv,c]=value.split('.');return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv)},key,bytes(c))));}
 const iv=crypto.getRandomValues(new Uint8Array(12));
 return b64(iv)+'.'+b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(value))));
}
const admin=(e,t,o)=>rest(e,t,{...o,admin:true});
const upsert=(e,t,body,cols)=>admin(e,t+'?on_conflict='+cols,{method:'POST',body,headers:{Prefer:'resolution=merge-duplicates,return=representation'}});
function configured(e,p){const ready=e.DB&&e.CONNECTOR_ENCRYPTION_KEY;if(guidedNames.includes(p))return Boolean(ready&&(p==='circleci'||e[p.toUpperCase()+'_URL']));return Boolean(ready&&(p!=='azure'||e.AZURE_ORGANIZATION)&&e[p.toUpperCase()+'_CLIENT_ID']&&e[p.toUpperCase()+'_CLIENT_SECRET']);}
async function tokenFor(e,org,p){
 const filter='organization_id=eq.'+org+'&provider=eq.'+p;
 const [row]=await admin(e,'connector_secrets?'+filter);
 if(!row)fail(409,'Connect the provider first.');
 const data=await crypt(e,row.ciphertext,true);
 if(guidedNames.includes(p))return data;
 if(data.expires_at&&data.expires_at<Date.now()+60000){
  if(!data.refresh_token)fail(401,'Provider access expired. Reconnect the account.');
  const next=await credentials(p,e,{grant_type:'refresh_token',refresh_token:data.refresh_token});
  await admin(e,'connector_secrets?'+filter,{method:'PATCH',body:{ciphertext:await crypt(e,{...data,...next})}});return next.access_token;
 }
 return data.access_token;
}
async function syncOne(e,org){
 const [j]=await admin(e,'rpc/claim_sync',{method:'POST',body:{org_id:org}});if(!j)return {processed:0};
 const q='sync_jobs?id=eq.'+j.id+'&lease=eq.'+j.lease;
 try{
  const token=await tokenFor(e,j.organization_id,j.provider);
  if(j.provider==='github'&&j.phase==='workflows'){
   const feed=await providerFetch('https://api.github.com/repos/'+j.repo.split('/').map(encodeURIComponent).join('/')+'/actions/workflows?per_page=50&page='+j.page,token);
   if(feed.workflows.length)await upsert(e,'pipelines',feed.workflows.map(w=>({organization_id:j.organization_id,project_id:j.project_id,external_id:String(w.id),name:w.name,path:w.path,enabled:w.state==='active'})),'project_id,external_id');
   await admin(e,q,{method:'PATCH',body:{state:'queued',phase:feed.workflows.length===50?'workflows':'runs',page:feed.workflows.length===50?j.page+1:1,tries:0,lease:null,available_at:new Date().toISOString()}});return {processed:1};
  }
  const rows=j.provider==='jenkins'?await jenkinsRuns(e,token,j.repo,j.page):await fetchRuns(j.provider,j.repo,j.page,token,e,j.cursor);
  const more=j.provider==='azure'?Boolean(rows.cursor):rows.length===50;
  if(rows.length)await upsert(e,'pipeline_runs',rows.map(r=>({...r,project_id:j.project_id,organization_id:j.organization_id})),'project_id,external_id');
  await admin(e,q,{method:'PATCH',body:{state:more?'queued':'done',cursor:rows.cursor||null,page:j.page+1,tries:0,last_error:null,lease:null,available_at:new Date().toISOString()}});
  if(!more)await admin(e,'integrations?organization_id=eq.'+j.organization_id+'&provider=eq.'+j.provider,{method:'PATCH',body:{last_sync_at:new Date().toISOString()}});
 }catch(err){await admin(e,q,{method:'PATCH',body:{state:j.tries>=5?'failed':'queued',lease:null,last_error:err.message.slice(0,300),available_at:new Date(Date.now()+60000*2**j.tries).toISOString()}});}
 return {processed:1};
}
async function dispatchOne(e){
 const [r]=await admin(e,'rpc/claim_execution',{method:'POST',body:{}});
 if(!r)return;
 let state='failed',detail='Workflow unavailable';
 try{
 const [w]=await admin(e,'pipelines?id=eq.'+r.workflow_id+'&select=*,projects(name,status,branch,provider)');
 if(w?.enabled&&w.projects.status==='Active'){
 const token=await tokenFor(e,w.organization_id,'github'),dest='https://api.github.com/repos/'+w.projects.name.split('/').map(encodeURIComponent).join('/')+'/actions/workflows/'+encodeURIComponent(w.external_id)+'/dispatches';
 state='uncertain';detail='Verify the provider run before retrying.';
 const res=await fetch(dest,{method:'POST',headers:{Authorization:'Bearer '+token,'User-Agent':'DevOps-Intelligence','Content-Type':'application/json'},body:JSON.stringify({ref:w.projects.branch}),signal:AbortSignal.timeout(15000),redirect:'manual'});
 state=res.ok?'accepted':res.status>=500?'uncertain':'failed';detail='GitHub HTTP '+res.status;
 }
 }catch{}
 await admin(e,'execution_requests?id=eq.'+r.id,{method:'PATCH',body:{state,detail,updated_at:new Date().toISOString()}});
}
export async function api(request,e,ctx){
 const url=new URL(request.url),path=url.pathname.slice(5),method=request.method,params=url.searchParams;
 const cookies=Object.fromEntries((request.headers.get('cookie')||'').split(/;\s*/).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)];}));
 const headers=new Headers({'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 const set=(n,v,age)=>headers.append('Set-Cookie',cookie(n,v,age));
 const json=v=>new Response(JSON.stringify(v),{headers});
 const redirect=where=>{headers.set('Location',where);return new Response(null,{status:303,headers});};
 const c=n=>cookies['__Host-di-'+n];
 try{
 if(path==='jobs/tick'&&method==='POST'){if(!e.JOB_SECRET||request.headers.get('Authorization')!=='Bearer '+e.JOB_SECRET)fail(403,'Worker authorization required.');await admin(e,'rpc/tick_reminders',{method:'POST',body:{}});await admin(e,'rpc/schedule_sync',{method:'POST',body:{}});await Promise.all([deliver(e),dispatchOne(e)]);return json(await syncOne(e));}
 if(path==='github/webhook'&&method==='POST'){
 const sig=request.headers.get('X-Hub-Signature-256')||'',delivery=request.headers.get('X-GitHub-Delivery');
 if(!e.GITHUB_WEBHOOK_SECRET||!/^sha256=[0-9a-f]{64}$/.test(sig)||!delivery||delivery.length>100)fail(403,'Webhook verification failed.');
 const raw=await request.arrayBuffer();if(raw.byteLength>2e6)fail(413,'Payload too large.');
 const key=await crypto.subtle.importKey('raw',enc.encode(e.GITHUB_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 if(!await crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.slice(7).match(/../g),s=>parseInt(s,16)),raw))fail(403,'Webhook verification failed.');
 const payload=JSON.parse(dec.decode(raw));if(payload.repository?.id)await admin(e,'rpc/queue_repository',{method:'POST',body:{repo_id:String(payload.repository.id),delivery}});return json({ok:true});}
 if(path==='telegram/hook'&&method==='POST'){
 if(!e.TELEGRAM_WEBHOOK_SECRET||request.headers.get('X-Telegram-Bot-Api-Secret-Token')!==e.TELEGRAM_WEBHOOK_SECRET)fail(403,'Webhook authorization required.');
 const {message}=await request.json();const code=message?.text?.match(/^\/start ([A-Za-z0-9_-]{43})$/)?.[1];
 if(code&&message.chat.type==='private'){const result=await admin(e,'telegram_links?code=eq.'+code+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString()),{method:'DELETE',headers:{Prefer:'return=representation'}});if(result.length)await admin(e,'rpc/store_connection',{method:'POST',body:{org_id:result[0].organization_id,kind:'telegram',account_name:message.from?.first_name||'Private chat',secret_value:await crypt(e,{chat:message.chat.id})}});}
 return json({ok:true});}
 if(!['GET','POST'].includes(method))fail(405,'Unsupported method.');
 if(method==='POST'&&request.headers.get('Origin')!==url.origin)fail(403,'Origin verification failed.');
 if(path==='status')return json({recoveryEmailEnabled:Boolean(e.RESET_EMAIL_API_KEY&&e.RESET_EMAIL_FROM),githubLoginEnabled:Boolean(e.GITHUB_LOGIN_CLIENT_ID&&e.GITHUB_LOGIN_CLIENT_SECRET),googleEnabled:Boolean(e.GOOGLE_CLIENT_ID&&e.GOOGLE_CLIENT_SECRET),authReady:Boolean(e.DB),connectors:Object.fromEntries([...Object.keys(providers),...guidedNames].map(p=>[p,configured(e,p)]))});
 if(!e.DB)fail(503,'Workspace database unavailable.');
 let body={};if(method==='POST'){const s=await request.text();if(s.length>2e6)fail(413,'Request too large.');try{body=s?JSON.parse(s):{};}catch{fail(400,'Invalid JSON.');}}
 if(path.startsWith('auth/')&&path!=='auth/password'){const result=await accountAction({e,path,method,body,c,set,json,redirect,url,request});if(result)return result;}
 const [user]=c('session')?await rowsOf(e,'select u.id,u.email,u.google_id,u.github_id,u.display_name from sessions s join users u on u.id=s.user_id where s.digest=? and s.expires>?',[await digest(c('session')),Date.now()]):[];
 if(!user)fail(401,'Sign in to your workspace.');
 const org=user.id,read=(t,o={})=>rest(e,t,{...o,userId:org}),scope='organization_id=eq.'+org;
 if(path==='workflow-summary')return json(await rowsOf(e,`
  with activity as (
   select project_id,pipeline,count(*) runs,sum(status='failed') failures,sum(status='success') successes,
    avg(duration_s) avg_seconds,max(started_at) last_run
   from pipeline_runs where organization_id=? group by project_id,pipeline
  ), names as (
   select project_id,pipeline from activity union select project_id,name from pipelines where organization_id=?
  )
  select p.name project,p.id project_id,n.pipeline,coalesce(a.runs,0) runs,coalesce(a.failures,0) failures,
   coalesce(a.successes,0) successes,a.avg_seconds,a.last_run
  from names n join projects p on p.id=n.project_id and p.organization_id=?
  left join activity a on a.project_id=n.project_id and a.pipeline=n.pipeline
  order by p.name,n.pipeline`,[org,org,org]));
 if(path==='audit')return json(await read('audit_logs?'+scope+'&order=created_at.desc&limit=200'));
 if(path==='reports/save'&&method==='POST'){
  if(!body.project||!body.analysis)fail(400,'A project analysis is required.');
  const id=crypto.randomUUID();await rowsOf(e,'insert into reports values(?,?,?)',[id,org,JSON.stringify(body)]);
  return json({url:url.origin+'/api/reports/file?id='+id});
 }
 if(path==='reports/file'&&method==='GET'){const [r]=await rowsOf(e,'select document from reports where id=? and user_id=?',[params.get('id'),org]);if(!r)fail(404,'Report unavailable.');return new Response(r.document,{headers});}
 if(path==='notifications')return json(await read('notification_events?'+scope+'&order=created_at.desc&limit=100'));
 if(path==='notifications/read'&&method==='POST'){if(!idPattern.test(body.id))fail(400,'Invalid notification.');await admin(e,'notification_events?'+scope+'&id=eq.'+body.id,{method:'PATCH',body:{read_at:new Date().toISOString()}});return json({ok:true});}
 if(path==='telegram/start'&&method==='POST'){requireConfig(e,['TELEGRAM_BOT_TOKEN','TELEGRAM_WEBHOOK_SECRET','CONNECTOR_ENCRYPTION_KEY']);const bot=await botApi(e,'getMe',{});const code=random();await admin(e,'telegram_links',{method:'POST',body:{code,organization_id:org,expires_at:new Date(Date.now()+600000).toISOString()}});return json({url:'https://t.me/'+bot.username+'?start='+code});}
 if(path==='telegram/disconnect'&&method==='POST'){await admin(e,'integrations?'+scope+'&provider=eq.telegram',{method:'DELETE'});return json({ok:true});}
 if(path==='me')return json({email:user.email,name:user.display_name,githubLinked:Boolean(user.github_id),googleLinked:Boolean(user.google_id)});
 if(path==='auth/password'&&method==='POST'){const hash=await passwordHash(body.password);await e.DB.batch([stmt(e,'update users set password=? where id=?',[hash,org]),stmt(e,'delete from sessions where user_id=? and digest<>?',[org,await digest(c('session'))]),stmt(e,'delete from resets where user_id=?',[org])]);return json({ok:true});}
 if(path==='projects'&&method==='GET')return json(await read('projects?'+scope+'&order=pinned.desc,position.asc,name.asc&limit=1000'));
 if(path==='workflows'){
  const offset=Number(params.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0)fail(400,'Invalid workflow offset.');
  return json(await read('pipelines?'+scope+'&select=*,projects(name,branch)&order=id&limit=500&offset='+offset));
 }
 if(path==='selection-profiles'){
  const prefix='selection-profile:';
  if(method==='GET')return json((await read('workspace_preferences?'+scope+'&user_id=eq.'+org+'&key=like.selection-profile:*&select=key&order=key')).map(row=>row.key.slice(prefix.length)));
  const name=String(body.name||'').trim();
  if(!name||name.length>80)fail(400,'Enter a profile name of up to 80 characters.');
  await read('workspace_preferences?'+scope+'&user_id=eq.'+org+'&key=eq.'+encodeURIComponent(prefix+name),{method:'DELETE'});
  return json({ok:true});
 }
 if(path==='execution-queue'&&method==='GET')return json(await read('execution_requests?select=state,detail,updated_at,pipelines(name),execution_batches!inner(scheduled_at,organization_id)&execution_batches.organization_id=eq.'+org+'&order=updated_at.desc&limit=50'));
 if(path==='execution-queue'&&method==='POST'){
 if(body.confirm!==true||!idPattern.test(body.batch)||!Array.isArray(body.ids)||body.ids.length>50||!body.ids.length||!body.ids.every(v=>idPattern.test(v)))fail(400,'Explicit confirmation and 1 to 50 workflow IDs are required.');
 await admin(e,'rpc/enqueue_execution',{method:'POST',body:{batch:body.batch,org,targets:body.ids,scheduled:body.scheduled,parallelism:body.concurrency}});return json({ok:true});
 }
 if(path==='execute'&&method==='POST'){
  if(body.confirm!==true||!idPattern.test(body.id)||!['dispatch','rerun','cancel'].includes(body.action))fail(400,'Explicit confirmation and a valid target are required.');
  const flow=body.action==='dispatch',table=flow?'pipelines':'pipeline_runs';
  const [target]=await read(table+'?'+scope+'&id=eq.'+body.id+'&select=*,projects(provider,name,branch,status)');
  if(!target||target.projects.provider!=='github'||target.projects.status!=='Active')fail(409,'An active GitHub project is required.');
  if((flow&&!target.enabled)||(body.action==='rerun'&&target.status!=='failed')||(body.action==='cancel'&&!['queued','running'].includes(target.status)))fail(409,'The target is ineligible for this action.');
  const ref=String(body.ref||target.projects.branch||'');if(flow&&(!ref||ref.length>255))fail(400,'Select a branch.');
  const token=await tokenFor(e,org,'github');
  const [log]=await admin(e,'audit_logs',{method:'POST',body:{organization_id:org,action:body.action,target:body.id},headers:{Prefer:'return=representation'}});
  const dest='https://api.github.com/repos/'+target.projects.name.split('/').map(encodeURIComponent).join('/')+'/actions/'+(flow?'workflows/'+encodeURIComponent(target.external_id)+'/dispatches':'runs/'+encodeURIComponent(target.external_id)+'/'+body.action);
  const res=await fetch(dest,{method:'POST',headers:{'User-Agent':'DevOps-Intelligence',Authorization:'Bearer '+token,'Content-Type':'application/json'},body:flow?JSON.stringify({ref}):undefined,redirect:'manual',signal:AbortSignal.timeout(15000)});
  await admin(e,'audit_logs?id=eq.'+log.id,{method:'PATCH',body:{result:res.ok?'accepted':'HTTP '+res.status}});if(!res.ok)fail(409,'GitHub declined this action (HTTP '+res.status+'). Check workflow triggers and Actions write permission.');return json({ok:true});
 }
 if(path==='integrations')return json(await read('integrations?'+scope));
 if(path==='analysis'){
  const id=params.get('project');if(!idPattern.test(id))fail(400,'Invalid project.');
  const data=await read('pipeline_runs?'+scope+'&project_id=eq.'+id+'&status=in.(success,failed)&duration_s=not.is.null&order=started_at.desc&limit=1000');
  const [counts]=await rowsOf(e,"select count(*) total,count(case when status='success' then 1 end) successful,count(case when status='failed' then 1 end) failed,count(case when status='running' then 1 end) running,count(case when status='queued' then 1 end) queued,count(case when status='cancelled' then 1 end) cancelled from pipeline_runs where organization_id=? and project_id=?",[org,id]);
  const [sync]=await rowsOf(e,'select state,last_error from sync_jobs where organization_id=? and project_id=? order by available_at desc limit 1',[org,id]);
  const prefs=await read('workspace_preferences?'+scope+'&key=in.(plans:'+id+',history:'+id+')');
  const pref=key=>prefs.find(x=>x.key===key+':'+id)?.value||[];
  return json({counts,sync,rows:data.map(r=>({pipeline:r.pipeline,id:r.external_id,time:Date.parse(r.started_at),status:Number(r.status==='failed'),duration:r.duration_s,seconds:['checkout','build','test','deploy'].map(k=>r.stages?.[k]??null),tests:r.test_failures,errors:r.deploy_errors})),plans:pref('plans'),history:pref('history')});
 }
 if(path==='projects/order'&&method==='POST'){if(!Array.isArray(body.ids)||body.ids.length>3000||!body.ids.every(id=>idPattern.test(id)))fail(400,'Invalid project order.');await read('rpc/order_projects',{method:'POST',body:{ids:body.ids}});return json({ok:true});}
 if(path==='jobs/progress'&&method==='POST'){
  let processed=0;
  for(let step=0;step<4;step++){
   if(!(await syncOne(e,org)).processed)break;
   processed++;
  }
  const [pending]=await rowsOf(e,"select min(available_at) as next from sync_jobs where organization_id=? and state in ('queued','processing')",[org]);
  return json({processed,next:pending.next});
 }
 if(path==='jobs')return json(await read('sync_jobs?'+scope+'&order=available_at.desc&limit=50&select=repo,state,last_error,page'));
 if(path==='activity/breakdown'){
  const start=params.get('start'),end=params.get('end'),outcome=params.get('status')||'';
  if(![start,end].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d)))||start>end||Date.parse(end)-Date.parse(start)>366*864e5)fail(400,'Invalid date range.');
  const page=Number(params.get('page')||0);
  if(!Number.isSafeInteger(page)||page<0||page>1000000)fail(400,'Invalid page.');
  const filter=monitoringFilter(org);
  const window=' from pipeline_runs join projects p on p.id=pipeline_runs.project_id where pipeline_runs.organization_id=? and date(started_at) between ? and ? and '+filter.sql;
  const windowArgs=[org,start,end,...filter.values];
  const source=window+(outcome?' and pipeline_runs.status=?':'')+(params.has('timed')?' and duration_s is not null':'');
  const args=outcome?[...windowArgs,outcome]:windowArgs;
  const [totals,projects,outcomes,percentiles,stages,runs]=await Promise.all([
   rowsOf(e,"select count(*) total,count(case when pipeline_runs.status='success' then 1 end) successful,count(case when pipeline_runs.status='failed' then 1 end) failed,count(case when pipeline_runs.status='running' then 1 end) running,count(case when pipeline_runs.status='queued' then 1 end) queued,count(case when pipeline_runs.status='cancelled' then 1 end) cancelled"+window,windowArgs),
   rowsOf(e,'select p.name label,p.provider,p.status project_status,count(*) runs,avg(duration_s) average'+source+' group by p.id order by runs desc,p.name',args),
   rowsOf(e,'select pipeline_runs.status label,count(*) runs,avg(duration_s) average'+source+' group by pipeline_runs.status order by runs desc',args),
   rowsOf(e,'with ranked as (select duration_s,row_number() over(order by duration_s) pos,count(*) over() n'+source+' and duration_s is not null) select count(*) timed,sum(duration_s) total_duration,avg(duration_s) average,max(case when pos=(n+1)/2 then duration_s end) p50,max(case when pos=(95*n+99)/100 then duration_s end) p95 from ranked',args),
   rowsOf(e,"with measured as (select stages"+source+") select j.key label,count(*) runs,avg(j.value) average from measured,json_each(measured.stages) j where j.type in ('integer','real') group by j.key order by average desc",args),
   rowsOf(e,'select pipeline_runs.id,pipeline,pipeline_runs.branch,commit_sha,started_at,duration_s,pipeline_runs.status,pipeline_runs.external_id,p.name project_name,p.provider,p.status project_status'+source+' order by started_at desc,pipeline_runs.id desc limit 51 offset ?',[...args,page*50])
  ]);
  return json({total:totals[0].total,counts:totals[0],projects,outcomes,percentiles:percentiles[0],stages,runs:runs.map(r=>({...r,projects:{name:r.project_name,provider:r.provider,status:r.project_status}}))});
 }
 if(path==='activity'){const start=params.get('start'),end=params.get('end');if(![start,end].every(v=>/^\d{4}-\d{2}-\d{2}$/.test(v))||start>end||Date.parse(end)-Date.parse(start)>366*864e5)fail(400,'Choose a date range up to one year.');return json(await read('rpc/daily_activity',{method:'POST',body:{start_day:start,end_day:end,monitoring:params.has('monitoring')}}));}
 if(path==='runs'){
  const q=new URLSearchParams({organization_id:'eq.'+org,select:'*,projects(name)',order:({duration:'duration_s.desc,started_at.desc,id.desc',status:'status.asc,started_at.desc,id.desc'})[params.get('sort')]||'started_at.desc,id.desc',limit:'51',offset:String(Math.max(0,parseInt(params.get('page'))||0)*50)});
  for(const [field,param] of [['project_id','project'],['id','id'],['status','status']])if(params.get(param))q.set(field,'eq.'+params.get(param));
  if(params.has('monitoring'))q.set('monitoring','1');
  const day=params.get('day');if(day){const n=Date.parse(day+'T00:00:00Z');if(!Number.isFinite(n))fail(400,'Invalid day.');q.append('started_at','gte.'+new Date(n).toISOString());q.append('started_at','lt.'+new Date(n+864e5).toISOString());}
  if(params.get('search'))q.set('pipeline','ilike.*'+params.get('search').replace(/[^\w .-]/g,'').slice(0,100)+'*');
  return json(await read('pipeline_runs?'+q));
 }
 if(path==='preferences'){const key=String(body.key||params.get('key')||'').slice(0,150);if(method==='POST'){await read('workspace_preferences?on_conflict=organization_id,user_id,key',{method:'POST',body:{organization_id:org,user_id:org,key,value:body.value},headers:{Prefer:'resolution=merge-duplicates'}});return json({ok:true});}return json((await read('workspace_preferences?'+scope+'&key=eq.'+encodeURIComponent(key)))[0]?.value??null);}
 if(path==='calendar'){if(method==='GET'){
  const from=params.get('from'),until=params.get('until');
  let bounds='';
  if(from||until){
   const a=Date.parse(from),b=Date.parse(until);
   if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||b-a>32*86400000)fail(400,'Invalid calendar period.');
   bounds='&'+new URLSearchParams([['scheduled_at','gte.'+new Date(a).toISOString()],['scheduled_at','lt.'+new Date(b).toISOString()]]);
  }
  return json(await read('calendar_events?'+scope+bounds+'&order=scheduled_at,id&limit=1000'));
 }if(!idPattern.test(body.project_id)||!body.title?.trim()||!Number.isFinite(Date.parse(body.scheduled_at)))fail(400,'Choose a project, title and date.');await admin(e,'calendar_events',{method:'POST',body:{organization_id:org,project_id:body.project_id,title:body.title.slice(0,200),kind:'Review',scheduled_at:body.scheduled_at}});return json({ok:true});}
 if(path==='project/update'&&method==='POST'){if(!idPattern.test(body.id))fail(400,'Invalid project.');const fields=Object.fromEntries(Object.entries(body).filter(([k])=>['pinned','monitored','priority','position','status'].includes(k)));if(body.review)fields.reviewed_at=new Date().toISOString();await admin(e,'projects?'+scope+'&id=eq.'+body.id,{method:'PATCH',body:fields});return json({ok:true});}
 if(path==='import'&&method==='POST'){
  const name=String(body.name||'').trim();if(!name||name.length>80||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>2000)fail(400,'Enter a pipeline name and up to 2,000 runs per import.');
  for(const r of body.rows)if(!r||!r.id||![0,1].includes(r.status)||!Number.isFinite(r.time)||!Number.isFinite(r.duration)||r.duration<0||!Array.isArray(r.seconds))fail(400,'Invalid telemetry.');
  const [p]=await upsert(e,'projects',{organization_id:org,name,provider:'file',external_id:name},'organization_id,provider,external_id');
  const rows=Array.from(new Map(body.rows.map(r=>[r.id,r])).values()).map(r=>({organization_id:org,project_id:p.id,external_id:String(r.id),pipeline:name,status:r.status?'failed':'success',started_at:new Date(r.time).toISOString(),duration_s:r.duration,stages:Object.fromEntries(['checkout','build','test','deploy'].map((s,i)=>[s,r.seconds[i]??null])),test_failures:r.tests,deploy_errors:r.errors}));
  await upsert(e,'pipeline_runs',rows,'project_id,external_id');return json({count:rows.length});
 }
 if(path==='logs'){
 const id=params.get('id');if(!idPattern.test(id))fail(400,'Invalid run.');
 const [run]=await read('pipeline_runs?'+scope+'&id=eq.'+id+'&select=external_id,projects(provider,name)');
 if(!run)fail(404,'Run unavailable.');
 const {provider:p,name}=run.projects;if(!['github','jenkins','gitlab'].includes(p))fail(404,'Use the provider run link to inspect retained logs.');
 const token=await tokenFor(e,org,p);
 if(p==='jenkins')return json(await jenkinsLog(e,token,name,run.external_id));
 const github=p==='github',base=github?'https://api.github.com/repos/'+name.split('/').map(encodeURIComponent).join('/'):'https://gitlab.com/api/v4/projects/'+encodeURIComponent(name);
 const found=await providerFetch(base+(github?'/actions/runs/':'/pipelines/')+encodeURIComponent(run.external_id)+'/jobs',token);
 const jobs=github?found.jobs:found,job=params.get('job');
 if(!job){
 const stages={};for(const j of jobs){const stage=['checkout','build','test','deploy'].find(s=>new RegExp('(^|[^a-z])'+s+'([^a-z]|$)','i').test(j.name));const start=Date.parse(j.started_at),end=Date.parse(j.completed_at||j.finished_at);if(stage&&Number.isFinite(start)&&end>=start)stages[stage]=(stages[stage]||0)+(end-start)/1000;}
 if(Object.keys(stages).length)await admin(e,'pipeline_runs?'+scope+'&id=eq.'+id,{method:'PATCH',body:{stages}});
 return json({jobs:jobs.map(j=>({id:String(j.id),name:j.name,status:j.conclusion||j.status})),stages});}
 if(!jobs.some(j=>String(j.id)===job))fail(404,'Job unavailable.');
 let res=await fetch(base+(github?'/actions/jobs/'+job+'/logs':'/jobs/'+job+'/trace'),{headers:{Authorization:'Bearer '+token,'User-Agent':'DevOps-Intelligence'},redirect:'manual',signal:AbortSignal.timeout(15000)});
 if(github&&res.status===302){const target=new URL(res.headers.get('Location'));if(target.protocol!=='https:')fail(502,'Invalid provider log URL.');res=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(15000)});}
 if(!res.ok)fail(404,'Log unavailable. Verify provider permissions and retention.');
 return json(await limitedText(res));}
 const [,provider,op]=path.split('/');if(!path.startsWith('connect/')||(!Object.hasOwn(providers,provider)&&!guidedNames.includes(provider)))fail(404,'Unknown operation.');
 const def=providers[provider],callback=url.origin+'/api/connect/'+provider+'/callback';
 if(!configured(e,provider))fail(503,'The administrator must configure this provider first.');
 if(op==='validate'&&guidedNames.includes(provider)&&method==='POST'){
 const auth={username:String(body.username||''),token:String(body.token||'')};const account=await validateGuided(provider,e,auth);
 await admin(e,'rpc/store_connection',{method:'POST',body:{org_id:org,kind:provider,account_name:account,secret_value:await crypt(e,auth)}});return json({ok:true});}
 if(op==='start'&&method==='POST'){
 if(!def)fail(400,'Use guided validation for this provider.');
  const state=random(),verifier=random(),challenge=b64(await crypto.subtle.digest('SHA-256',enc.encode(verifier)));
  set('flow',await crypt(e,{org,provider,state,verifier,expires:Date.now()+600000}),600);
  const q=new URLSearchParams({client_id:e[provider.toUpperCase()+'_CLIENT_ID'],redirect_uri:callback,response_type:'code',state});
  if(provider==='github')q.set('prompt','select_account');
  if(def.scope)q.set('scope',def.scope);if(provider!=='bitbucket'){q.set('code_challenge',challenge);q.set('code_challenge_method','S256');}
  if(provider==='gmail'){q.set('access_type','offline');q.set('prompt','consent');}
  return json({url:def.auth+'?'+q});
 }
 if(op==='callback'&&method==='GET'){
  if(!c('flow'))fail(400,'Authorization expired.');const f=await crypt(e,c('flow'),true);set('flow','',0);
  if(f.org!==org||f.provider!==provider||f.state!==params.get('state')||f.expires<Date.now())fail(400,'Authorization cancelled or invalid. Reconnect.');
  if(provider==='github'&&params.get('error')==='access_denied')return redirect('/?auth=github-connect-cancelled#connectors');
  if(!params.get('code'))fail(400,'Authorization cancelled or invalid. Reconnect.');
  const data=await credentials(provider,e,{grant_type:'authorization_code',code:params.get('code'),redirect_uri:callback,...(provider==='bitbucket'?{}:{code_verifier:f.verifier})});
  const me=provider==='azure'?(await providerFetch('https://dev.azure.com/'+encodeURIComponent(e.AZURE_ORGANIZATION)+'/_apis/connectionData',data.access_token)).authenticatedUser:await providerFetch(def.api+def.me,data.access_token);
  if(provider==='gmail'&&!me.email_verified)fail(403,'Verify your Google account email.');
  await admin(e,'rpc/store_connection',{method:'POST',body:{org_id:org,kind:provider,account_name:me.login||me.username||me.display_name||me.providerDisplayName||me.email,secret_value:await crypt(e,data)}});
  return redirect('/#connectors');
 }
 if(op==='disconnect'&&method==='POST'){
  let revoked=false;
  if(['github','gitlab','gmail'].includes(provider)){
   const [stored]=await admin(e,'connector_secrets?'+scope+'&provider=eq.'+provider);
   if(stored){const data=await crypt(e,stored.ciphertext,true),prefix=provider.toUpperCase(),client=e[prefix+'_CLIENT_ID'],secret=e[prefix+'_CLIENT_SECRET'];
   const target=provider==='github'?'https://api.github.com/applications/'+encodeURIComponent(client)+'/token':provider==='gitlab'?'https://gitlab.com/oauth/revoke':'https://oauth2.googleapis.com/revoke';
   const opts=provider==='github'?{method:'DELETE',headers:{Authorization:'Basic '+btoa(client+':'+secret),'User-Agent':'DevOps-Intelligence','Content-Type':'application/json'},body:JSON.stringify({access_token:data.access_token})}:{method:'POST',body:new URLSearchParams({token:data.refresh_token||data.access_token,...(provider==='gitlab'?{client_id:client,client_secret:secret}:{})})};
   try{revoked=(await fetch(target,{...opts,redirect:'manual',signal:AbortSignal.timeout(10000)})).ok;}catch{}}
  }
  await admin(e,'integrations?'+scope+'&provider=eq.'+provider,{method:'DELETE'});return json({ok:true,revoked});
 }
 const token=await tokenFor(e,org,provider);
 const list=n=>provider==='jenkins'?jenkinsRepos(e,token,n):discover(provider,token,n,e);
 if(op==='repos')return json(await list(Math.max(1,parseInt(params.get('page'))||1)));
 if(op==='sync'&&method==='POST'){
  const repos=await list(Math.max(1,parseInt(body.page)||1)),selected=repos.filter(r=>body.ids?.includes(r.external_id));
  if(!selected.length)fail(400,'Select an accessible repository.');
  const projects=await upsert(e,'projects',selected.map(repo=>({...repo,organization_id:org,provider})),'organization_id,provider,external_id');
  await e.DB.batch(projects.map(p=>stmt(e,"insert into sync_jobs(organization_id,repo,provider,project_id,phase) values(?,?,?,?,?) on conflict(project_id) where state in ('queued','processing') do nothing",[org,p.name,provider,p.id,provider==='github'?'workflows':'runs'])));
  ctx?.waitUntil?.(syncOne(e,org).catch(()=>{}));return json({queued:selected.length});
 }
 fail(404,'Unsupported provider operation.');
 }catch(err){return new Response(JSON.stringify({error:err.status?err.message:'The request could not be completed.'}),{status:err.status||(/unique constraint/i.test(err.message)?409:502),headers});}
}

