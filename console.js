const root=document.querySelector('#root');
const nav={dashboard:['Overview','dashboard'],connectors:['Connectors','integrations'],projects:['Main projects','projects'],pipelines:['Pipeline runs','pipelines'],customize:['Customization','account'],calendar:['Calendar','clock'],alerts:['Notifications','alerts'],predict:['Failure prediction','predict'],optimize:['Optimization','optimize'],reports:['Reports','reports'],import:['Import logs','file'],account:['Account','shield']};
const catalog=[
 ['github','GitHub','GH','Repositories and GitHub Actions workflows','violet'],
 ['gitlab','GitLab','GL','Projects and CI/CD pipelines','amber'],
 ['bitbucket','Bitbucket','BB','Repositories and Pipelines history','blue'],
 ['jenkins','Jenkins','JK','Build jobs on your Jenkins controller','red'],
 ['azure','Azure DevOps','AZ','Organizations, repositories and builds','blue'],
 ['circleci','CircleCI','CI','CircleCI account credential validation','green'],
 ['redis','Redis','RD','Queue and cache infrastructure','red'],
 ['docker','Docker Registry','DK','Validate access to a Registry V2 catalog','blue'],
 ['kubernetes','Kubernetes','K8','Validate pod access in a selected namespace','green']
];
let pipelineNames=[],chosenPipeline='';
let guided='',notes=[],channels={},logData=null,logQuery='',workflows=[],executionQueue=[],selection=[],capacity=50;
let capabilities={},user=null,projectsList=[],connections=[],jobs=[],rows=[],daily=[],events=[],repositories=[],provider='',repoPage=1,modelProject='',project=null,analysis=null,details=null;
const authRedirect=new URLSearchParams(location.search).get('auth');
const authMessages={'google-existing':'This email already has an account. Sign in with your email and password, then connect Google from Account.','google-link-email':'Use the same verified email address as your workspace account to connect Google.','google-linked':'That Google account is already connected to another workspace account.'};
if(Object.hasOwn(authMessages,authRedirect))history.replaceState(null,'',location.pathname+location.hash);
let route='',projectFilter='',day='',status='',term='',page=0,range=30,calendarDate=localDateKey(new Date()),calendarView='month',busy=false,notice=Object.hasOwn(authMessages,authRedirect)?authMessages[authRedirect]:'',drawer=false,revision=0;
const today=()=>new Date().toISOString().slice(0,10);
let start=new Date(Date.now()-29*864e5).toISOString().slice(0,10),end=today();
const format=v=>v?new Date(v).toLocaleString():'—';
const badge=(s)=>'<span class="tag '+(s==='success'?'green':s==='failed'?'red':'')+'">'+safe(s)+'</span>';
const option=(v,label,selected)=>'<option value="'+safe(v)+'" '+(v===selected?'selected':'')+'>'+safe(label)+'</option>';
const options=(values,sel)=>values.map(v=>option(v,v,sel)).join('');
const nos=(s,extra='')=>'<div class="emptybox"><b>'+s+'</b>'+extra+'</div>';
const action=(act,label,extra='')=>'<button class="btn" data-act="'+act+'" '+extra+'>'+label+'</button>';
const returnKey='devops.signInDestination';
function validDestination(value){
 return Object.hasOwn(nav,value)&&value!=='account'||/^run\/[a-f0-9-]{36}$/i.test(value||'');
}
function rememberDestination(value){if(validDestination(value)){try{sessionStorage.setItem(returnKey,value);}catch{}}}
function takeDestination(){let value;try{value=sessionStorage.getItem(returnKey);sessionStorage.removeItem(returnKey);}catch{}return validDestination(value)?value:'dashboard';}
async function api(path,body){const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();
 if(r.status===401&&user&&d.error==='Sign in to your workspace.'){rememberDestination(location.hash.slice(1));user=null;root.replaceChildren();history.replaceState(null,'','#account');location.reload();throw Error('Session expired. Sign in again.');}
 if(!r.ok)throw Object.assign(Error(d.error||'Request failed'),{status:r.status});return d;}
function worker(op,input){const w=new Worker('/engine.js');return new Promise((resolve,reject)=>{w.onmessage=e=>{w.terminate();e.data.error?reject(Error(e.data.error)):resolve(e.data.value);};w.onerror=e=>{w.terminate();reject(Error(e.message));};w.postMessage({op,input});});}
function runTable(data){
 if(!data.length)return nos('No pipeline execution data is available.');
 return '<div class="wraptable"><table><thead><tr><th>Pipeline / Run</th><th>Project</th><th>Branch</th><th>Commit</th><th>Started</th><th>Duration</th><th>Status</th></tr></thead><tbody>'+data.map(r=>'<tr><td><a class="textlink" href="#run/'+safe(r.id)+'">'+safe(r.pipeline)+' · '+safe(r.external_id)+'</a></td><td>'+safe(r.projects?.name||'—')+'</td><td>'+safe(r.branch||'—')+'</td><td>'+safe(r.commit_sha?.slice(0,8)||'—')+'</td><td>'+format(r.started_at)+'</td><td>'+secs(r.duration_s)+'</td><td>'+badge(r.status)+'</td></tr>').join('')+'</tbody></table></div>';
}
const projectSelect=(sel,all=false)=>'<select id="pickProject">'+(all?option('','All projects',sel):'')+projectsList.map(p=>option(p.id,p.name,sel)).join('')+'</select>';
function overviewPage(){
 const sum=k=>daily.reduce((a,r)=>a+Number(r[k]),0);
 const byDay=new Map(daily.map(r=>[r.day,r])),days=[];
 for(let t=Date.parse(start);t<=Date.parse(end)&&days.length<367;t+=864e5){const day=new Date(t).toISOString().slice(0,10);days.push({day,total:0,...byDay.get(day)});}
 const max=Math.max(1,...days.map(x=>x.total));
 return '<div class="row toolbar"><h2>Pipeline activity</h2><span class="sp"></span><select aria-label="Date range" id="range">'+[[1,'Today'],[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 90 days'],[0,'Custom dates']].map(([n,t])=>option(String(n),t,String(range))).join('')+'</select></div>'+(range===0?'<form id="dates"><label>From<input type=date name=start value="'+start+'" required></label><label>Through<input type=date name=end value="'+end+'" required></label><button class="btn">Apply</button></form>':'')+
 '<div class="grid g4">'+stat('Total runs',user?sum('total'):'—')+stat('Successful',user?sum('successful'):'—')+stat('Failed',user?sum('failed'):'—')+stat('Running',user?sum('running'):'—')+'</div>'+box('Runs by day',daily.length?'<div class="chart">'+days.map(d=>'<button data-day="'+d.day+'" title="'+d.day+' · '+d.total+' runs" aria-label="'+d.day+', '+d.total+' runs" style="--h:'+Math.max(2,d.total/max*100)+'%"></button>').join('')+'</div><small>'+start+' to '+end+' · UTC</small>':nos(user?'No pipeline execution data is available.':'Connect your workspace to view daily activity.',link('connectors','Open connectors')))+box('Recent runs',runTable(rows.slice(0,5)));
}
function connectorsPage(){
 const rows=catalog.map(([id,name,mark,desc,color])=>{const conn=connections.find(x=>x.provider===id),enabled=capabilities.connectors?.[id],implemented=true;
 return '<article class="card conn"><div class="row"><span class="provider '+color+'">'+(brandPaths[id]?'<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="'+brandPaths[id]+'"></path></svg>':mark)+'</span><span class="sp"></span>'+badge(conn?'Connected':enabled?'Available':implemented?'Setup required':'Unavailable')+'</div><h2>'+name+'</h2><p>'+desc+'</p>'+(conn?'<small>'+safe(conn.account)+' · Last sync '+format(conn.last_sync_at)+'</small><div class="row">'+(['github','gitlab','bitbucket','jenkins','azure'].includes(id)?action('discover','Select repositories','data-p="'+id+'"'):'')+action('disconnect','Disconnect','data-p="'+id+'"')+'</div>':implemented?action(enabled&&user?(['jenkins','redis','docker','circleci','kubernetes'].includes(id)?'guided':'connect'):'setup',enabled&&user?'Connect':enabled?'Sign in to connect':'View setup','data-p="'+id+'"'):'<small>Adapter pending</small>')+'</article>';}).join('');
 const list=provider?box('Select repositories · '+provider,'<form id="repos"><div class="stack">'+(repositories.length?'<label class="inline"><input type="checkbox" data-repo-all>Select all on this page</label>':'')+''+(repositories.length?repositories.map(r=>'<label class="inline"><input type="checkbox" name="repo" value="'+safe(r.external_id)+'">'+safe(r.name)+'</label>').join(''):'No accessible repositories on this page.')+'</div><div class="row">'+(repoPage>1?action('repo-prev','Previous','type=button'):'')+(repositories.length===30?action('repo-next','Next','type=button'):'')+'<button class="btn pri">Import selected</button></div></form>'):'';
 return (guided?box('Validate '+guided,'<form id=guided><label>Username, if required<input name=username autocomplete=off></label><label>Provider credential<input name=token type=password autocomplete=off required></label><button class="btn pri">Test and connect</button></form>'):'')+'<p class="intro">'+(connections.length?connections.length+' authorized connection(s).':'No platforms connected. Connect GitHub, Jenkins or another supported provider to get started.')+'</p>'+list+'<div class="tiles">'+rows+'</div>'+box('Synchronization queue',jobs.length?jobs.map(j=>metric(safe(j.repo),safe(j.state)+(j.last_error?' · '+safe(j.last_error):''))).join(''):nos('No sync jobs recorded.'));
}
function runsPage(){
 return '<form id="runFilters">'+projectSelect(projectFilter,true)+'<label>Pipeline<input name=q value="'+safe(term)+'"></label><label>Outcome<select name=status>'+option('','All outcomes',status)+options(['success','failed','cancelled','queued','running'],status)+'</select></label><label>UTC date<input type=date name=day value="'+safe(day)+'"></label><button class="btn">Filter</button></form>'+box('Execution history',runTable(rows.slice(0,50))+'<div class="row">'+(page?action('prev','Previous'):'')+'<span>Page '+(page+1)+'</span>'+(rows.length>50?action('next','Next'):'')+'</div>');
}
function detailPage(){
 if(!details)return nos('Run unavailable.');
 const r=details;
 return box(r.pipeline+' · '+r.external_id,[['Outcome',r.status],['Project',r.projects?.name],['Branch',r.branch],['Commit',r.commit_sha],['Triggered by',r.actor],['Trigger',r.trigger_type],['Started',format(r.started_at)],['Ended',format(r.ended_at)],['Duration',secs(r.duration_s)]].map(([l,v])=>metric(l,safe(v??'—'))).join(''))+box('Execution evidence',Object.entries(r.stages||{}).filter(([,v])=>v!==null).map(([s,v])=>metric(safe(s),secs(v))).join('')+'<p>Test failures '+safe(r.test_failures??'unknown')+' · Deployment errors '+safe(r.deploy_errors??'unknown')+'</p>'+(r.source_url&&/^https:\/\//.test(r.source_url)?'<a class="btn" rel="noopener noreferrer" target="_blank" href="'+safe(r.source_url)+'">Open provider run and logs ↗</a>':'<p>No provider log link is available for this run.</p>'));
}
function projectPage(custom){
 return box(custom?'Monitoring selections':'Project priorities',projectsList.length?projectsList.map((p,i)=>'<article class="project-row" draggable=true data-id="'+p.id+'"><div class="row"><strong>'+safe(p.name)+'</strong><span class="sp"></span>'+badge(p.status)+'</div><p>'+safe(p.description||p.provider)+'</p><div class="row">'+(custom?action('monitor',p.monitored?'Monitoring enabled':'Monitoring paused','data-id="'+p.id+'"'):action('pin',p.pinned?'Unpin':'Pin','data-id="'+p.id+'"'))+'<select aria-label="Priority" data-priority="'+p.id+'">'+options(['Critical','High','Medium','Low'],p.priority)+'</select><select aria-label="Project status" data-state="'+p.id+'">'+options(['Active','Paused','Rollback Required','Archived'],p.status)+'</select>'+action('up','Move up','data-id="'+p.id+'" '+(!i?'disabled':''))+action('review','Mark reviewed','data-id="'+p.id+'"')+action('history','Run history','data-id="'+p.id+'"')+'</div></article>').join(''):nos('No projects imported yet.',link('connectors','Browse connectors')));
}
function calendar(){
 const {first,dates}=calendarWindow(calendarDate,calendarView);
 const multi=calendarView!=='day';
 const weekdays=multi?['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(label=>'<strong>'+label+'</strong>').join(''):'';
 const offset=calendarView==='month'?'<span></span>'.repeat(first.getDay()):'';
 const cells=dates.map(key=>{
  const entries=events.filter(event=>localDateKey(new Date(event.scheduled_at))===key);
  const reviews=entries.map(event=>'<small>'+safe(new Date(event.scheduled_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+' '+safe(event.title)+'</small>').join('');
  return '<div><time datetime="'+key+'">'+Number(key.slice(-2))+'</time>'+reviews+(!multi&&!reviews?'<p>No reviews scheduled.</p>':'')+'</div>';
 }).join('');
 return box('Review calendar','<div class="row"><label>View<select id="calendar-view">'+['month','week','day'].map(v=>option(v,v[0].toUpperCase()+v.slice(1),calendarView)).join('')+'</select></label><label>Go to date<input type="date" id="calendar-date" value="'+calendarDate+'"></label></div><div class="cal '+(multi?'':'cal-day')+'">'+weekdays+offset+cells+'</div>')+(projectsList.length?box('Schedule review','<form id=event>'+projectSelect(modelProject)+'<label>Title<input name=title required maxlength=200></label><label>Review time<input type=datetime-local name=when required></label><button class="btn pri">Save review</button></form>'):'');
}
let resetToken=location.hash.match(/^#reset\/([A-Za-z0-9_-]{43})$/)?.[1]||'';if(resetToken)history.replaceState(null,'','#account');
let authMode='login',authEmail='';
function authPage(){
 if(!capabilities.authReady)return box('Database unavailable','<p>Contact the workspace administrator to restore database access.</p>');
 if(user)return box('Signed in',metric('Account',safe(user.email))+metric('Google sign-in',user.googleLinked?'Connected':'Not connected')+(user.googleLinked?'':action('googleLink','Connect Google account'))+action('logout','Sign out')+'<form id=password><label>New password<input type=password autocomplete=new-password name=password minlength=8 required></label><button class="btn">Update password</button></form>');
 const login=authMode==='login',recover=authMode==='recover';
 if(recover&&!capabilities.recoveryEmailEnabled)return '<section class="auth-panel"><div class="eyebrow"><span aria-hidden="true">—</span> ACCOUNT</div><h1>Password recovery</h1><p>Email recovery is unavailable for this workspace. If you are signed in on another tab or device, open Account, enter a new password and choose Update password. Otherwise, contact your workspace administrator to enable reset emails.</p><div class="auth-switch"><button type="button" data-auth-mode="login">Back to sign in</button></div></section>';
 const heading=login?'Sign in':recover?'Reset your password':'Create an account';
 const description=login?'Access your workspace to track runs and investigate failures.':recover?'Enter your account email to receive a reset link.':'Use your email to get started with DevOps Intelligence.';
 const password=recover?'':`<div class="auth-field"><div class="auth-label-row"><label for="auth-password">Password</label>${login?'<button type="button" data-auth-mode="recover">Forgot password?</button>':''}</div><div class="auth-password"><input id="auth-password" name="password" type="password" autocomplete="${login?'current-password':'new-password'}" ${login?'':'minlength="8"'} required><button type="button" data-toggle-password aria-controls="auth-password">Show</button></div></div>`;
 return `<section class="auth-panel"><div class="eyebrow"><span aria-hidden="true">—</span> WORKSPACE ACCESS</div><h1>${heading}</h1><p>${description}</p><div id="notice" role="status">${safe(notice)}</div>
 <form id="auth"><div class="auth-field"><label for="auth-email">Email address</label><input id="auth-email" name="email" type="email" autocomplete="email" value="${safe(authEmail)}" placeholder="you@company.com" required></div>${password}
 <button class="btn pri auth-submit" value="${authMode}" ${busy?'disabled':''}>${login?'Sign in':recover?'Send reset link':'Create account'}</button></form>
 ${!recover&&capabilities.googleEnabled?'<div class="auth-divider">or</div><button class="btn auth-google" data-act="google">Continue with Google</button>':''}
 <div class="auth-switch">${login?'New to DevOps Intelligence? <button type="button" data-auth-mode="signup">Create an account</button>':'<button type="button" data-auth-mode="login">Back to sign in</button>'}</div></section>`;
}
function renderSignedOut(){
 if(resetToken){root.innerHTML='<main class="auth-main"><section class="auth-panel"><div class="eyebrow"><span aria-hidden="true">—</span> ACCOUNT</div><h1>Reset password</h1><form id="reset-password"><label>New password<input type="password" name="password" minlength="8" maxlength="256" autocomplete="new-password" required></label><button class="btn pri">Save password</button></form><p role="status">'+safe(notice)+'</p></section></main>';return;}
 const steps=[['projects','Source','Repository changes'],['pipelines','Build & test','Workflow execution'],['predict','Analysis','Failure signals and logs']];
 root.innerHTML=`<main class="auth-layout">
 <section class="auth-brand"><div class="auth-wordmark">${LOGO}<span>DevOps Intelligence</span></div><div class="auth-overview"><div class="eyebrow"><span aria-hidden="true">—</span> PIPELINE WORKSPACE</div><h1>Review pipeline runs with clear evidence.</h1><p>Connect a CI provider to inspect job logs, compare run outcomes, and review stage durations.</p><ol class="auth-flow" aria-label="How pipeline analysis works">${steps.map(([icon,title,detail])=>`<li><span class="auth-node">${ic(icon,20)}</span><span><strong>${title}</strong><small>${detail}</small></span></li>`).join('')}</ol><details class="platform-directory"><summary>Browse supported connectors</summary><dl>${catalog.map(([id,name,mark,desc])=>`<div><dt>${name}</dt><dd>${desc}</dd></div>`).join('')}</dl></details></div></section>
 <div class="auth-main">${capabilities.authReady?authPage():`<section class="auth-panel"><h1>Sign in</h1><p role="status">${safe(notice||'Authentication setup is required. Contact your workspace administrator.')}</p></section>`}<footer class="legal-links"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a></footer></div>
 </main>`;
}
function logsPage(){
 if(!details)return '';
 const base=action('logs','Retrieve job logs');
 if(!logData)return box('Log viewer',base);
 if(logData.jobs)return box('Available jobs',logData.jobs.map(j=>action('jobLog',safe(j.name)+' · '+safe(j.status),'data-job="'+safe(j.id)+'"')).join(' ')||'No retained jobs.');
 const lines=logData.text.split(/\r?\n/),match=lines.filter(l=>l.toLowerCase().includes(logQuery.toLowerCase()));
 const patterns=[['Compilation',/compilation (failed|error)|error TS[0-9]+:/i],['Test failure',/assertionerror|tests? failed/i],['Dependency resolution',/unable to resolve dependency|ERESOLVE/i],['Configuration',/invalid configuration|invalid yaml/i],['Infrastructure',/runner system failure|agent offline/i],['Network',/ECONNRESET|ENETUNREACH/],['Authorization',/permission denied|unauthorized/i],['Resource exhaustion',/out of memory|no space left on device/i],['Deployment',/rollout failed|deployment failed/i],['Timeout',/timed out|deadline exceeded/i]];
 const evidence=patterns.map(([label,re])=>[label,lines.find(l=>re.test(l))]).filter(([,l])=>l);
 const causes=evidence.length?box('Possible failure causes',evidence.map(([label,l])=>'<h3>'+label+'</h3><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+safe(l.slice(0,400))+'</pre>').join('')):box('Failure evidence','<p>No recognized cause in the retrieved excerpt.</p>');
 return causes+box('Execution log',base+'<form id=logfilter><label>Search log<input name=query value="'+safe(logQuery)+'"></label><button class=btn>Search</button></form><p>'+match.length+' matching lines · showing first 500'+(logData.truncated?' · provider excerpt limited to 512 KB':'')+'</p><pre style="max-height:420px;overflow:auto;background:var(--bg);padding:14px">'+match.slice(0,500).map(l=>'<span style="color:'+(/error|failed|fatal/i.test(l)?'var(--bad)':/warn/i.test(l)?'var(--warn)':'inherit')+'">'+safe(l)+'</span>').join('\n')+'</pre>'+action('downloadLog','Download retrieved log'));
}
function execBtn(op,id,label){return action('execute',op==='dispatch'?'Run workflow':op==='rerun'?'Retry failed run':'Cancel run','data-op="'+op+'" data-target="'+safe(id)+'" data-label="'+safe(label)+'"');}
function runControls(){if(!details||!['queued','running','failed'].includes(details.status)||projectsList.find(p=>p.id===details.project_id)?.provider!=='github')return '';return box('Execution controls',execBtn(details.status==='failed'?'rerun':'cancel',details.id,details.pipeline+' #'+details.external_id));}
let workflowSearch='',workflowProject='',workflowPageIndex=0,profileNames=[],activeProfile='';
async function loadWorkflows(){
 const all=[];
 for(;;){
  const batch=await api('workflows?offset='+all.length);
  all.push(...batch);
  if(batch.length<500)return all;
 }
}
function matchingWorkflows(){
 const query=workflowSearch.toLowerCase();
 return workflows.filter(w=>(!workflowProject||w.project_id===workflowProject)&&(w.name+' '+w.projects.name).toLowerCase().includes(query));
}
function workflowPage(){
 if(!workflows.length)return box('Monitored workflows',nos('No workflows imported yet.',link('connectors','Browse connectors')));
 const filtered=matchingWorkflows(),chosen=new Set(selection),last=Math.max(0,Math.ceil(filtered.length/50)-1);
 workflowPageIndex=Math.min(workflowPageIndex,last);
 const visible=filtered.slice(workflowPageIndex*50,(workflowPageIndex+1)*50);
 const profiles='<form id="selection-profile"><label>Profile name<input name="name" maxlength="80" value="'+safe(activeProfile)+'" required></label><button class="btn">Save named profile</button></form>'+
 (profileNames.length?'<label>Saved profiles<select id="profile-choice">'+option('','Choose a profile','')+profileNames.map(n=>option(n,n,activeProfile)).join('')+'</select></label>'+action('deleteProfile','Delete profile',activeProfile?'':'disabled'):'');
 const filters='<form id="workflow-filter"><label>Repository<select name="project">'+option('','All repositories',workflowProject)+[...new Map(workflows.map(w=>[w.project_id,w.projects.name]))].map(([id,name])=>option(id,name,workflowProject)).join('')+'</select></label><label>Search workflows<input name="query" value="'+safe(workflowSearch)+'"></label><button class="btn">Filter</button></form>';
 const controls='<div class="row"><label>Selection limit<input type="number" id="capacity" min="1" max="3000" list="limits" value="'+capacity+'"></label><datalist id="limits">'+[50,200,500,1000,2000,3000].map(n=>'<option value="'+n+'">').join('')+'</datalist>'+action('bulkSelect','Select matching workflows')+action('saveSelection','Save selection')+'</div>';
 const items=visible.map(w=>'<div class="project-row row"><label class="inline"><input type="checkbox" data-wf="'+w.id+'" '+(chosen.has(w.id)?'checked':'')+'>'+safe(w.name)+'</label><small>'+safe(w.projects.name)+'</small><span class="sp"></span>'+(w.enabled?execBtn('dispatch',w.id,w.projects.name+' / '+w.name):'Disabled')+'</div>').join('');
 return box('Monitoring profiles',profiles)+box('Monitored workflows','<p>'+workflows.filter(w=>chosen.has(w.id)).length+' selected · '+workflows.length+' available</p>'+filters+controls+(items||'<p>No matching workflows.</p>')+(last?'<div class="row">'+action('wfPrev','Previous',workflowPageIndex?'':'disabled')+' Page '+(workflowPageIndex+1)+' of '+(last+1)+' '+action('wfNext','Next',workflowPageIndex<last?'':'disabled')+'</div>':''));
}
function executionPage(){
 const form=workflows.length?'<form id=batch><label>Dispatch time (blank for now)<input type=datetime-local name=when></label><label>Concurrent dispatch requests<input type=number min=1 max=4 value=1 name=concurrency required></label><button class=btn>Review selected executions</button></form>':'';
 return box('Execution queue',form+(executionQueue.length?executionQueue.map(r=>metric(safe(r.pipelines.name),safe(r.state)+' · '+format(r.execution_batches.scheduled_at))).join(''):'<p>No executions queued.</p>'));
}
function notificationsPage(){
 const gmail=connections.some(c=>c.provider==='gmail'),telegram=connections.some(c=>c.provider==='telegram');
 return box('Delivery channels','<div class="row">'+(gmail?action('disconnect','Disconnect Gmail','data-p="gmail"'):action(capabilities.connectors?.gmail?'connect':'setup','Connect Gmail','data-p="gmail"'))+(telegram?action('unlinkTelegram','Disconnect Telegram'):action('telegram','Link Telegram chat'))+'</div><form id=notifications>'+['failure','review'].map(k=>'<fieldset><legend>'+(k==='failure'?'Pipeline failures':'Unreviewed projects')+'</legend>'+['gmail','telegram'].map(c=>'<label class=inline><input type=checkbox name="'+k+'" value="'+c+'" '+(channels[k]?.includes(c)?'checked':'')+'>'+c+'</label>').join('')+'</fieldset>').join('')+'<button class="btn pri">Save preferences</button></form>')+box('Notification history',notes.length?notes.map(n=>'<div class=project-row><b>'+safe(n.title)+'</b><p>'+safe(n.detail||'')+' · '+format(n.created_at)+'</p>'+(n.read_at?'Read':action('readNote','Mark read','data-id="'+n.id+'"'))+'</div>').join(''):nos('No notifications recorded.'));
}
function importsPage(){return box('Import pipeline telemetry','<form id=import><label>Pipeline name<input name=name required maxlength=80></label><label>CSV, JSON or JSON Lines<input type=file name=file required></label><button class="btn pri">Import runs</button></form><p>Include id, started_at, status and duration_s. Optional stage times are checkout_s, build_s, test_s and deploy_s. Imports are stored in your workspace database.</p>');}
function insights(){
 if(!project||!analysis)return nos('Choose a project with completed runs.');
 if(route==='predict')return prediction();if(route==='optimize')return optimization();
 return box('Project exports',action('csv','Download telemetry CSV')+' '+action('report','Download analysis JSON')+' '+action('storeReport','Save private report'));
}
function render(){
 if(!user){renderSignedOut();return;}
 const routes={dashboard:overviewPage,connectors:connectorsPage,projects:()=>projectPage(false),customize:()=>workflowPage()+executionPage()+projectPage(true),calendar,alerts:notificationsPage,pipelines:runsPage,run:()=>detailPage()+runControls()+logsPage(),predict:insights,optimize:insights,reports:insights,import:importsPage,account:authPage};
 let content=(user||route==='account')?(routes[route]||overviewPage)():authPage();
 if(user&&['predict','optimize','reports'].includes(route))content='<div class="row"><label>Project '+projectSelect(modelProject)+'</label><label>Pipeline<select id=pickPipeline>'+options(pipelineNames,chosenPipeline)+'</select></label></div>'+content;
 const name=nav[route]?.[0]||'Run details';
 const menuIcon='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
 const navItems=Object.entries(nav).map(([r,[t]],i)=>'<a class="'+(r===route?'on':'')+'" href="#'+r+'"><span class="nav-num" aria-hidden="true">'+String(i+1).padStart(2,'0')+'</span><span>'+t+'</span></a>').join('');
 root.innerHTML='<div class="app"><header class="worktop"><button data-act=menu class=menu aria-label="Toggle navigation">'+menuIcon+'</button><a class="worktop-brand" href="#dashboard">'+LOGO+'<span>DevOps Intelligence</span></a><form id="globalSearch" class="header-search" role="search"><span class="header-search-icon">'+ic('search',16)+'</span><input type="search" name="query" aria-label="Search pipeline runs" placeholder="Search pipeline runs" value="'+safe(term)+'"></form><span class="sp"></span><a class="worktop-user" href="#account" aria-label="Account"><span class="worktop-user-icon">'+ic('user',16)+'</span><span>'+safe(user?.email||'Account')+'</span></a></header><aside class="side '+(drawer?'open':'')+'">'+navItems+'</aside><main class="page stack"><div class="ph"><div><div class="eyebrow"><span aria-hidden="true">—</span> '+safe(name.toUpperCase())+'</div><h1>'+safe(name)+'</h1></div></div><div role=status id=notice>'+safe(notice)+'</div>'+content+'<footer class="legal-links"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a></footer></main></div>';
}
async function refresh(){
 const requested=location.hash.slice(1);
 if(!user&&requested!=='account'){rememberDestination(requested||'connectors');history.replaceState(null,'','#account');}
 if(user&&requested==='continue')history.replaceState(null,'','#'+takeDestination());
 const epoch=++revision;route=location.hash.slice(1).split('/')[0]||'connectors';if(!Object.hasOwn(nav,route)&&route!=='run')route='dashboard';
 if(user){const [ps,cs]=await Promise.all([api('projects'),api('integrations')]);if(epoch!==revision)return;projectsList=ps;connections=cs;
  const query=new URLSearchParams({project:projectFilter,day,status,search:term,page:String(page)});
  if(route==='dashboard'){[daily,rows]=await Promise.all([api('activity?'+new URLSearchParams({start,end})),api('runs')]);}
  if(route==='pipelines')rows=await api('runs?'+query);
  if(route==='run')details=(await api('runs?id='+encodeURIComponent(location.hash.split('/')[1]||'missing')))[0];
  if(route==='customize'){[workflows,executionQueue,profileNames]=await Promise.all([loadWorkflows(),api('execution-queue'),api('selection-profiles')]);const saved=await api('preferences?key=selection');selection=saved?.ids||[];capacity=saved?.capacity||50;}
  if(route==='connectors')jobs=await api('jobs');
  if(route==='alerts'){[notes,channels]=await Promise.all([api('notifications'),api('preferences?key=notifications')]);channels=channels||{};}
  if(route==='calendar'){const {first,end}=calendarWindow(calendarDate,calendarView);events=await api('calendar?'+new URLSearchParams({from:first.toISOString(),until:end.toISOString()}));}
  if(['predict','optimize','reports'].includes(route)){
   modelProject=ps.some(p=>p.id===modelProject)?modelProject:ps[0]?.id||'';project=null;analysis=null;
   if(modelProject){const all=await api('analysis?project='+modelProject);pipelineNames=[...new Set(all.rows.map(r=>r.pipeline))];chosenPipeline=pipelineNames.includes(chosenPipeline)?chosenPipeline:pipelineNames[0]||'';const key=encodeURIComponent(chosenPipeline);const [plans,history]=await Promise.all(['plans:','history:'].map(k=>api('preferences?key='+encodeURIComponent(k+modelProject+':'+key))));project={name:chosenPipeline,rows:all.rows.filter(r=>r.pipeline===chosenPipeline),plans:plans||[],history:history||[]};analysis=await worker('analyse',project.rows);}
  }
 }if(epoch===revision)render();
}
async function perform(fn){if(busy)return;busy=true;notice='';try{await fn();}catch(e){notice=e.message;}finally{busy=false;render();}}
async function listing(){repositories=await api('connect/'+provider+'/repos?page='+repoPage);}
async function updateProject(id,fields){await api('project/update',{id,...fields});await refresh();}
async function reorder(from,to){const list=projectsList.map(p=>p.id);list.splice(list.indexOf(from),1);list.splice(list.indexOf(to),0,from);await api('projects/order',{ids:list});await refresh();}
document.addEventListener('click',event=>{
 const el=event.target.closest('button');if(!el)return;const a=el.dataset.act||el.dataset.action,p=el.dataset.p,id=el.dataset.id;
 if(el.dataset.authMode&&!busy){
  authEmail=document.querySelector('#auth-email')?.value??authEmail;
  authMode=el.dataset.authMode;notice='';render();
  (document.querySelector('#auth-email')||document.querySelector('[data-auth-mode="login"]'))?.focus();return;
 }
 if(el.hasAttribute('data-toggle-password')){
  const field=document.querySelector('#auth-password');
  field.type=field.type==='password'?'text':'password';
  el.textContent=field.type==='password'?'Show':'Hide';return;
 }
 if(!a&&!el.dataset.day&&!el.dataset.stage)return;
 perform(async()=>{
  if(el.dataset.day){day=el.dataset.day;page=0;projectFilter=status=term='';location.hash='pipelines';return;}
  if(a==='bulkSelect'){const count=Number(document.querySelector('#capacity').value);if(!Number.isInteger(count)||count<1||count>3000)throw Error('Enter a number between 1 and 3,000.');capacity=count;selection=matchingWorkflows().slice(0,count).map(w=>w.id);}
  if(a==='wfPrev')workflowPageIndex--;if(a==='wfNext')workflowPageIndex++;
  if(a==='deleteProfile'&&activeProfile&&confirm('Delete '+activeProfile+'?')){await api('selection-profiles',{name:activeProfile});profileNames=profileNames.filter(n=>n!==activeProfile);activeProfile='';}
  if(a==='saveSelection'){await api('preferences',{key:'selection',value:{ids:selection,capacity}});notice='Monitoring selection saved.';}
  if(a==='execute'){const op=el.dataset.op,target=el.dataset.target,label=el.dataset.label;if(!confirm('Confirm '+op+' for '+label+'? This sends a real request to GitHub.'))return;await api('execute',{action:op,id:target,confirm:true});notice='GitHub accepted the request.';}
  if(a==='guided')guided=p;
  if(a==='telegram')location.assign((await api('telegram/start',{})).url);
  if(a==='unlinkTelegram'){await api('telegram/disconnect',{});await refresh();}
  if(a==='readNote'){await api('notifications/read',{id});await refresh();}
  if(a==='logs'||a==='jobLog'){logData=await api('logs?id='+details.id+(a==='jobLog'?'&job='+encodeURIComponent(el.dataset.job):''));logQuery='';}
  if(a==='downloadLog')download('run-log.txt',logData.text,'text/plain');
  if(a==='menu')drawer=!drawer;
  if(a==='setup')notice=!capabilities.authReady?'The workspace database must be available before connecting providers.':!user?'Sign in from Account to connect a provider.':'Register the OAuth application and configure its client ID and secret in hosting settings.';
  if(a==='googleLink')location.assign((await api('auth/google/link',{})).url);
  if(a==='connect'||a==='google')location.assign((await api(a==='google'?'auth/google':'connect/'+p+'/start',{})).url);
  if(a==='discover'){provider=p;repoPage=1;await listing();}
  if(a==='repo-prev'||a==='repo-next'){repoPage+=a==='repo-prev'?-1:1;await listing();}
  if(a==='disconnect'&&confirm('Disconnect '+p+' and remove its saved credentials?')){const result=await api('connect/'+p+'/disconnect',{});provider='';notice=result.revoked?'Disconnected and revoked provider access.':'Disconnected. Review the remaining grant in your provider account.';await refresh();}
  if(a==='logout'){await api('auth/logout',{});takeDestination();history.replaceState(null,'','#account');location.reload();}
  if(a==='prev'||a==='next'){page+=a==='prev'?-1:1;await refresh();}
  const obj=projectsList.find(x=>x.id===id);
  if(a==='pin')await updateProject(id,{pinned:!obj.pinned});if(a==='monitor')await updateProject(id,{monitored:!obj.monitored});if(a==='review')await updateProject(id,{review:true});
  if(a==='up'){const i=projectsList.indexOf(obj);if(i>0)await reorder(id,projectsList[i-1].id);}
  if(a==='history'){projectFilter=id;page=0;day=term=status='';location.hash='pipelines';}
  if(el.dataset.stage||a==='save'){const key=(a==='save'?'history:':'plans:')+modelProject+':'+encodeURIComponent(chosenPipeline);const value=a==='save'?[...project.history,{at:Date.now(),prob:analysis.model.prob,n:project.rows.length}]:project.plans.includes(el.dataset.stage)?project.plans.filter(s=>s!==el.dataset.stage):[...project.plans,el.dataset.stage];await api('preferences',{key,value});await refresh();}
  if(a==='storeReport'){const saved=await api('reports/save',{project:project.name,analysis,plan:project.plans,history:project.history});const a=document.createElement('a');a.href=saved.url;a.rel='noopener noreferrer';a.target='_blank';a.click();notice='Private report saved to your workspace.';}
  if(a==='csv')download('pipeline-runs.csv',csv(project.rows),'text/csv');if(a==='report')download('pipeline-report.json',JSON.stringify({project:project.name,analysis,plan:project.plans,history:project.history},null,2),'application/json');
 });
});
document.addEventListener('submit',e=>{e.preventDefault();const form=e.target,d=new FormData(form),b=Object.fromEntries(d),submit=e.submitter?.value;
 perform(async()=>{if(form.id==='reset-password'){await api('auth/reset',{token:resetToken,password:b.password});resetToken='';notice='Password updated. Sign in with your new password.';return;}if(form.id==='auth'){authEmail=b.email;const intent=submit||authMode;const result=await api('auth/'+intent,b);if(intent==='login'||result.signedIn){user=await api('me');location.hash=takeDestination();}else notice=intent==='recover'?'If an account exists for this email, check your inbox for a reset link.':'Check your inbox to confirm your email.';}
 if(form.id==='globalSearch'){term=b.query.trim();projectFilter=status=day='';page=0;if(location.hash!=='#pipelines'){location.hash='pipelines';return;}}
 if(form.id==='workflow-filter'){workflowSearch=b.query.trim();workflowProject=b.project;workflowPageIndex=0;return;}
 if(form.id==='selection-profile'){const name=b.name.trim();if(!name)throw Error('Enter a profile name.');if(profileNames.includes(name)&&!confirm('Replace saved profile '+name+'?'))return;await api('preferences',{key:'selection-profile:'+name,value:{ids:selection,capacity}});activeProfile=name;profileNames=await api('selection-profiles');notice='Profile saved.';return;}
 if(form.id==='batch'){
  const targets=workflows.filter(w=>selection.includes(w.id)&&w.enabled);
  if(!targets.length||targets.length>50)throw Error('Select 1 to 50 enabled workflows for dispatch.');
  const scheduled=b.when?new Date(b.when):new Date(),summary=targets.map(w=>w.projects.name+' / '+w.name+' @ '+w.projects.branch).join('\n');
  if(!confirm('Authorize '+targets.length+' GitHub dispatch request(s) at '+scheduled.toLocaleString()+'?\n\n'+summary))return;
  await api('execution-queue',{ids:targets.map(w=>w.id),scheduled:scheduled.toISOString(),batch:crypto.randomUUID(),concurrency:Number(b.concurrency),confirm:true});notice='Authorized requests queued.';
 }
 if(form.id==='guided'){await api('connect/'+guided+'/validate',b);guided='';notice='Provider connection validated.';}
 if(form.id==='notifications'){await api('preferences',{key:'notifications',value:{failure:d.getAll('failure'),review:d.getAll('review')}});notice='Delivery preferences saved.';}
 if(form.id==='logfilter')logQuery=b.query;
 if(form.id==='password'){await api('auth/password',b);notice='Password updated.';}
 if(form.id==='repos'){const ids=d.getAll('repo');if(!ids.length)throw Error('Select at least one repository.');await api('connect/'+provider+'/sync',{ids,page:repoPage});provider='';notice='Selected repositories queued for synchronization.';}
 if(form.id==='dates'){if(b.start>b.end||Date.parse(b.end)-Date.parse(b.start)>365*864e5)throw Error('Select a range of up to one year.');start=b.start;end=b.end;}
 if(form.id==='runFilters'){projectFilter=form.querySelector('select').value;status=b.status;day=b.day;term=b.q;page=0;}
 if(form.id==='event')await api('calendar',{project_id:form.querySelector('select').value,title:b.title,scheduled_at:new Date(b.when).toISOString()});
 if(form.id==='import'){if(b.file.size>12*1024*1024)throw Error('Maximum file size is 12 MB.');const data=await worker('parse',await b.file.text());for(let i=0;i<data.length;i+=2000)await api('import',{name:b.name,rows:data.slice(i,i+2000)});notice=data.length+' runs processed.';}
 await refresh();});});
document.addEventListener('change',e=>{const t=e.target;if(t.id==='profile-choice'){perform(async()=>{if(!t.value){activeProfile='';return;}const saved=await api('preferences?key='+encodeURIComponent('selection-profile:'+t.value));if(!saved)throw Error('Profile no longer exists.');activeProfile=t.value;selection=saved.ids;capacity=saved.capacity;});return;}if(t.hasAttribute('data-repo-all')){for(const field of t.form.querySelectorAll('[name=repo]'))field.checked=t.checked;return;}if(t.name==='repo'){const fields=[...t.form.querySelectorAll('[name=repo]')],all=t.form.querySelector('[data-repo-all]');all.checked=fields.every(f=>f.checked);all.indeterminate=!all.checked&&fields.some(f=>f.checked);return;}if(t.dataset.wf){selection=t.checked?[...new Set([...selection,t.dataset.wf])]:selection.filter(v=>v!==t.dataset.wf);render();return;}if(!['range','calendar-date','calendar-view','pickPipeline'].includes(t.id)&&!(t.id==='pickProject'&&['predict','reports','optimize'].includes(route))&&!t.dataset.priority&&!t.dataset.state)return;perform(async()=>{
 if(t.id==='range'){range=Number(t.value);if(range){end=today();start=new Date(Date.now()-(range-1)*864e5).toISOString().slice(0,10);}await refresh();}
 if(t.id==='pickPipeline'){chosenPipeline=t.value;await refresh();}if(t.id==='calendar-date'||t.id==='calendar-view'){if(t.id==='calendar-view')calendarView=t.value;else calendarDate=t.value||localDateKey(new Date());await refresh();}
 if(t.id==='pickProject'&&['predict','reports','optimize'].includes(route)){modelProject=t.value;await refresh();}
 if(t.dataset.priority)await updateProject(t.dataset.priority,{priority:t.value});if(t.dataset.state)await updateProject(t.dataset.state,{status:t.value});
 });});
let dragging='';document.addEventListener('dragstart',e=>{dragging=e.target.closest('[draggable]')?.dataset.id||'';});document.addEventListener('dragover',e=>{if(dragging)e.preventDefault();});document.addEventListener('drop',e=>{const target=e.target.closest('[draggable]')?.dataset.id;if(target&&dragging&&target!==dragging){e.preventDefault();const from=dragging;perform(()=>reorder(from,target));}dragging='';});
addEventListener('hashchange',()=>{drawer=false;notice='';logData=null;refresh().catch(e=>{notice=e.message;render();});});
(async()=>{try{capabilities=await api('status');if(capabilities.authReady){try{user=await api('me');}catch(err){if(err.status!==401)throw err;}}await refresh();}catch(e){notice=e.message;route='connectors';render();}})();

