const root=document.querySelector('#root');
const nav={
 connectors:['Connectors','integrations'],
 dashboard:['Overview','dashboard'],
 audit:['Audit log','shield'],
 calendar:['Calendar','clock'],
 customize:['Customization','account'],
 dormant:['Dormant pipelines','clock'],
 predict:['Failure prediction','predict'],
 import:['Import logs','file'],
 projects:['Main projects','projects'],
 models:['Model registry','predict'],
 alerts:['Notifications','alerts'],
 optimize:['Optimization','optimize'],
 pipelines:['Pipeline runs','pipelines'],
 reports:['Reports','reports'],
 sync:['Sync center','integrations'],
 access:['Authentication and Access','shield'],
 account:['Account','shield']
};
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
const authMessages={'github-existing':'This email already has an account. Sign in first, then connect GitHub from Account.','github-email':'GitHub needs a verified primary email matching your workspace account when linking.','github-linked':'This GitHub identity or workspace account is already linked.','github-cancelled':'GitHub authorization was cancelled.','github-connect-cancelled':'GitHub authorization was cancelled. Your saved connection is unchanged.','google-existing':'This email already has an account. Sign in with your email and password, then connect Google from Account.','google-link-email':'Use the same verified email address as your workspace account to connect Google.','google-linked':'That Google account is already connected to another workspace account.'};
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
 return Object.hasOwn(nav,value)&&value!=='account'||/^access\/[a-zA-Z0-9_-]{43}$/.test(value||'')||/^run\/[a-f0-9-]{36}$/i.test(value||'')||/^overview-detail\/[a-z-]+\/\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}(?:\/\d{1,6})?$/.test(value||'');
}
function rememberDestination(value){if(validDestination(value)){try{sessionStorage.setItem(returnKey,value);}catch{}}}
function takeDestination(){let value;try{value=sessionStorage.getItem(returnKey);sessionStorage.removeItem(returnKey);}catch{}return validDestination(value)?value:'connectors';}
async function api(path,body){const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();
 if(r.status===401&&user&&d.error==='Sign in to your workspace.'){rememberDestination(location.hash.slice(1));user=null;root.replaceChildren();history.replaceState(null,'','#account');location.reload();throw Error('Session expired. Sign in again.');}
 if(!r.ok)throw Object.assign(Error(d.error||'Request failed'),{status:r.status});return d;}
function worker(op,input){const w=new Worker('/engine.js');return new Promise((resolve,reject)=>{w.onmessage=e=>{w.terminate();e.data.error?reject(Error(e.data.error)):resolve(e.data.value);};w.onerror=e=>{w.terminate();reject(Error(e.message));};w.postMessage({op,input});});}
function runInspectorButton(run,label){
 return '<button type="button" class="btn run-expand" data-act="inspectRun" data-id="'+safe(run.id)+'" aria-haspopup="dialog">'+safe(label)+'</button>';
}
let activeRunInspector=null;
function closeRunInspector(){
 const previous=activeRunInspector?.trigger;
 activeRunInspector=null;
 const dialog=document.querySelector('#run-inspector');
 if(dialog){dialog.close();dialog.remove();}
 previous?.focus();
}
function stageName(value){
 const text=String(value||'').toLowerCase();
 if(/checkout|source code|clone/.test(text))return 'Checkout';
 if(/deploy|publish|release/.test(text))return 'Deploy';
 if(/test|lint|quality/.test(text))return 'Test';
 if(/build|compile|package/.test(text))return 'Build';
 return 'Other jobs';
}
function runStageSections(jobs){
 const groups=new Map(['Checkout','Build','Test','Deploy','Other jobs'].map(name=>[name,[]]));
 for(const job of jobs){
  const grouped=new Map();
  for(const step of job.steps||[]){
   const key=stageName(step.name);
   if(!grouped.has(key))grouped.set(key,[]);
   grouped.get(key).push(step);
  }
  const jobStage=stageName(job.stage||job.name);
  if(!grouped.has(jobStage)&&jobStage!=='Other jobs')grouped.set(jobStage,[]);
  if(!grouped.size)grouped.set(jobStage,[]);
  for(const [stage,steps] of grouped)groups.get(stage).push({job,steps});
 }
 return [...groups].map(([stage,items])=>'<section class="run-stage"><h3>'+stage+'</h3>'+
  (items.length?items.map(({job,steps})=>'<div class="run-stage-job"><strong>'+safe(job.name)+'</strong> '+badge(job.status||'unknown')+
   (steps.length?'<ul>'+steps.map(step=>'<li>'+safe(step.name)+' <small>'+safe(step.status||'unknown')+'</small></li>').join('')+'</ul>':'')+
   action('inspectorJobLog','View job log','data-job="'+safe(job.id)+'" data-job-label="'+safe(job.name)+'"')+'</div>').join(''):'<p>No matching steps were reported for this stage.</p>')+'</section>').join('');
}
function renderRunInspector(){
 const state=activeRunInspector;
 if(!state)return;
 let dialog=document.querySelector('#run-inspector');
 if(!dialog){
  dialog=document.createElement('dialog');
  dialog.id='run-inspector';dialog.className='overview-dialog';
  dialog.setAttribute('aria-labelledby','run-inspector-title');
  dialog.innerHTML='<header class="overview-dialog-header"><h2 id="run-inspector-title">Pipeline run details</h2><button class="btn" type="button" data-act="closeRunInspector" autofocus>Close</button></header><div class="overview-dialog-body"></div>';
  root.append(dialog);dialog.addEventListener('cancel',event=>{event.preventDefault();closeRunInspector();});
  dialog.showModal();
 }
 const body=dialog.querySelector('.overview-dialog-body');
 if(!state.run){body.innerHTML='<p role="status">'+safe(state.error||'Loading run details...')+'</p>';return;}
 const run=state.run;
 const source=run.source_url&&/^https:\/\//.test(run.source_url)?'<a class="btn" href="'+safe(run.source_url)+'" target="_blank" rel="noopener noreferrer">Open provider run and full logs</a>':'';
 const commit=run.commit_sha?safe(run.commit_sha):'Unavailable';
 const details=box(run.pipeline,recordTable(['Repository','Run','Outcome','Branch','Runtime'],[[run.projects?.name,run.external_id,run.status,run.branch,secs(run.duration_s)]])+
  '<p class="run-commit">Source commit: <code>'+commit+'</code></p><div class="row"><a class="btn" href="#run/'+safe(run.id)+'">Full run details</a>'+source+'</div>');
 const logs=state.log?.text!=null?'<section class="card"><h3>'+safe(state.jobLabel||'Provider execution log')+'</h3><pre class="run-inspector-log">'+safe(state.log.text||'The provider returned an empty log.')+'</pre>'+
  (state.log.truncated?'<p>Excerpt limited to 512 KB. Open the provider run for the complete retained log.</p>':'')+'</section>':'';
 const stages=state.jobs?runStageSections(state.jobs):'';
 body.innerHTML=details+(state.error?'<p role="status">'+safe(state.error)+'</p>':'')+(state.loading?'<p role="status">Loading provider logs...</p>':'')+stages+logs;
 if(state.jobLabel&&logs)body.querySelector('.run-inspector-log')?.scrollIntoView({block:'nearest'});
}
async function inspectRun(id,trigger){
 const state={id,trigger,loading:true};
 activeRunInspector=state;
 renderRunInspector();
 try{
  const [run]=await api('runs?id='+encodeURIComponent(id));
  if(!run)throw Error('Run unavailable.');
  if(activeRunInspector!==state)return;
  state.run=run;renderRunInspector();
  const platform=projectsList.find(p=>p.id===run.project_id)?.provider||run.projects?.provider;
  if(platform&&!['github','gitlab','jenkins'].includes(platform))throw Error('Use the provider run link to see the retained logs for this platform.');
  const log=await api('logs?id='+encodeURIComponent(id));
  if(log.jobs)state.jobs=log.jobs;else state.log=log;
 }catch(error){state.error=error.message;}
 finally{state.loading=false;if(activeRunInspector===state)renderRunInspector();}
}
async function inspectJob(job,label){
 const state=activeRunInspector;
 if(!state||state.loading)return;
 state.loading=true;state.error='';state.log=null;state.jobLabel=label;
 renderRunInspector();
 try{state.log=await api('logs?'+new URLSearchParams({id:state.id,job}));}
 catch(error){state.error=error.message;}
 finally{state.loading=false;if(activeRunInspector===state)renderRunInspector();}
}
function runTable(data){
 if(!data.length)return nos('No pipeline execution data is available.');
 return '<div class="wraptable"><table><thead><tr><th>Pipeline / Run</th><th>Project</th><th>Branch</th><th>Commit</th><th>Started</th><th class="run-duration">Duration</th><th>Status</th><th>Logs</th></tr></thead><tbody>'+data.map(r=>'<tr><td>'+runInspectorButton(r,r.pipeline+' - '+r.external_id)+'</td><td>'+safe(r.projects?.name||'—')+'</td><td>'+safe(r.branch||'—')+'</td><td>'+safe(r.commit_sha?.slice(0,8)||'—')+'</td><td>'+format(r.started_at)+'</td><td class="run-duration">'+secs(r.duration_s)+'</td><td>'+badge(r.status)+'</td><td>'+runInspectorButton(r,'Logs')+'</td></tr>').join('')+'</tbody></table></div>';
}
const projectSelect=(sel,all=false)=>'<select id="pickProject">'+(all?option('','All projects',sel):'')+projectsList.map(p=>option(p.id,p.name,sel)).join('')+'</select>';
let insightPlatform='',insightSearch='';
const matchingProjects=()=>projectsList.filter(p=>(!insightPlatform||p.provider===insightPlatform)&&p.name.toLowerCase().includes(insightSearch.trim().toLowerCase()));
function insightPicker(){
 const providers=[...new Set(projectsList.map(p=>p.provider))].sort();
 return '<div class="pipeline-filter"><label>Platform<select id="insight-platform">'+option('','All platforms',insightPlatform)+providers.map(p=>option(p,metricPlatform(p),insightPlatform)).join('')+'</select></label>'+
 '<label>Search repositories<input type="search" id="insight-search" value="'+safe(insightSearch)+'"></label>'+
 '<label>Repository<select id="pickProject">'+insightOptions()+'</select></label>'+
 (route==='predict'?action('runPrediction','Run prediction','type="button"'+(modelProject?'':' disabled')):'')+'</div>';
}
function insightOptions(){
 const matches=matchingProjects();
 return option('',matches.length?'Choose a repository':'No matching repositories',modelProject)+matches.map(p=>option(p.id,p.name,modelProject)).join('');
}
let overviewDay='',overviewDayPage=0,overviewDayRows=[];
let chartDetail=null,overviewDialog=null,overviewContext=null,overviewRepos=[],overviewRepoPage=0;
const chartColors={Successful:'#21754a',Failed:'#c44232',Cancelled:'#737784',Running:'#2b6cc4',Other:'#a36f18'};
const chartDateLabel=new Intl.DateTimeFormat('en',{day:'numeric',month:'short',timeZone:'UTC'});
function activityPlot(days){
 if(!days.length)return nos('Choose a date range.');
 const peak=Math.max(1,...days.map(d=>d.total));
 const legend=Object.entries(chartColors).map(([key,color])=>'<span><i style="background:'+color+'"></i>'+key+'</span>').join('');
 const bars=days.map(d=>{
  const values={Successful:d.successful||0,Failed:d.failed||0,Cancelled:d.cancelled||0,Running:d.running||0,Other:d.total-(d.successful||0)-(d.failed||0)-(d.cancelled||0)-(d.running||0)};
  const label=d.day+', '+d.total+' runs';
  return '<button class="day-chart-button" type="button" data-day="'+d.day+'" aria-pressed="'+(overviewDay===d.day)+'" aria-label="'+label+'" title="'+label+'"><span class="day-chart-count">'+d.total+'</span><span class="day-chart-track">'+
   Object.entries(values).filter(([,v])=>v>0).map(([key,value])=>'<span style="height:'+100*value/peak+'%;background:'+chartColors[key]+'"></span>').join('')+
   '</span><span class="day-chart-date">'+chartDateLabel.format(new Date(d.day))+'</span></button>';
 }).join('');
 return '<p>Select a date to see which runs executed that day.</p><div class="activity-legend">'+legend+'</div><div class="day-chart" aria-label="Daily pipeline runs">'+bars+'</div><small>'+start+' to '+end+' UTC</small>';
}
function selectedOverviewDay(day){
 if(!day)return '';
 const data=daily.find(r=>r.day===day);
 const header='<div class="day-summary">'+stat('Total runs',data?.total||0)+stat('Successful',data?.successful||0)+stat('Failed',data?.failed||0)+stat('Running',data?.running||0)+stat('Cancelled',data?.cancelled||0)+'</div>';
 return '<div id="overview-day-details">'+box('Runs on '+day+' UTC',header+runTable(overviewDayRows.slice(0,50))+
  '<div class="row metric-pages">'+(overviewDayPage?action('dayPrevious','Previous page'):'')+(overviewDayRows.length>50?action('dayNext','Next page'):'')+action('clearOverviewDay','Close date details')+'</div>')+'</div>';
}
function overviewRepositories(){
 const rows=overviewRepos.slice(0,25);
 return box('Imported repositories',(rows.length?
  '<p>Repository counts show imported runs for the selected dates across all workflows in each repository.</p><div class="wraptable"><table><thead><tr><th>Repository</th><th>Platform</th><th>Import state</th><th>Runs in range</th><th>Successful</th><th>Failed</th><th>All imported runs</th><th>History</th></tr></thead><tbody>'+
  rows.map(r=>'<tr><td>'+safe(r.name)+'</td><td>'+safe(metricPlatform(r.provider))+'</td><td>'+safe(r.import_state||'&mdash;')+'</td><td>'+Number(r.in_range)+'</td><td>'+Number(r.successful)+'</td><td>'+Number(r.failed)+'</td><td>'+Number(r.imported)+'</td><td>'+action('history','View runs','data-id="'+safe(r.id)+'"')+'</td></tr>').join('')+
  '</tbody></table></div><div class="row metric-pages">'+(overviewRepoPage?action('overviewRepoPrev','Previous'):'')+'<span>Page '+(overviewRepoPage+1)+'</span>'+(overviewRepos.length>25?action('overviewRepoNext','Next'):'')+'</div>':
  nos('No repositories imported yet.',link('connectors','Open Connectors'))));
}
const overviewMetrics={
 all:{label:'Total runs'},success:{label:'Successful',status:'success'},failed:{label:'Failed',status:'failed'},
 running:{label:'Running',status:'running'},cancelled:{label:'Cancelled',status:'cancelled'},workflows:{label:'Known workflows'},
 'success-rate':{label:'Success rate',status:'success',rate:true},'failure-rate':{label:'Failure rate',status:'failed',rate:true},
 duration:{label:'Average runtime',timed:true}
};
const metricPath=(key,from,to,page=0)=>'#overview-detail/'+key+'/'+from+'/'+to+(page?'/'+page:'');
function overviewMetricRoute(){
 const match=location.hash.match(/^#overview-detail\/([a-z-]+)\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})(?:\/(\d{1,6}))?$/);
 if(!match||!Object.hasOwn(overviewMetrics,match[1]))return null;
 const [,key,from,to,page='0']=match;
 return {key,from,to,page:Number(page),...overviewMetrics[key]};
}
function chartMetric(label,value,key){
 return '<button type="button" class="card stat chart-metric" aria-haspopup="dialog" data-act="openOverviewMetric" data-id="'+key+'"><small>'+label+'</small><b>'+value+'</b></button>';
}
async function fetchMetric(detail){
 if(detail.key==='workflows')return {known:await loadWorkflows()};
 const filters=new URLSearchParams({start:detail.from,end:detail.to,page:String(detail.page)});
 if(detail.status)filters.set('status',detail.status);
 if(detail.timed)filters.set('timed','1');
 return {data:await api('activity/breakdown?'+filters)};
}
function closeOverviewDialog(){
 const key=overviewDialog?.key;
 overviewDialog=null;
 document.querySelector('#overview-dialog')?.close();
 document.querySelector('#overview-dialog')?.remove();
 if(key)document.querySelector('[data-act="openOverviewMetric"][data-id="'+key+'"]')?.focus();
}
function renderOverviewDialog(){
 if(route!=='dashboard'||!overviewDialog)return;
 const detail=overviewDialog;
 const previous=document.querySelector('#overview-dialog');
 const dialog=previous||document.createElement('dialog');
 dialog.id='overview-dialog';
 dialog.className='overview-dialog';
 dialog.setAttribute('aria-labelledby','overview-dialog-title');
 dialog.innerHTML='<header class="overview-dialog-header"><h2 id="overview-dialog-title">'+safe(detail.label)+' breakdown</h2><button class="btn" type="button" data-act="closeOverviewMetric" autofocus>Close</button></header><div class="overview-dialog-body">'+
  (detail.error?nos(safe(detail.error)):detail.result?breakdownPage(detail,detail.result,true):'<p role="status">Loading breakdown...</p>')+'</div>';
 if(!previous){
  root.append(dialog);
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeOverviewDialog();});
  dialog.showModal();
 }
}
async function openOverviewDialog(key,page=0){
 if(!Object.hasOwn(overviewMetrics,key))return;
 const detail={key,from:start,to:end,page,...overviewMetrics[key]};
 overviewDialog=detail;
 renderOverviewDialog();
 try{detail.result=await fetchMetric(detail);}catch(error){detail.error=error.message;}
 if(overviewDialog===detail)renderOverviewDialog();
}
const metricPlatform=id=>catalog.find(([key])=>key===id)?.[1]||(id==='file'?'File import':id||'&mdash;');
function breakdownPage(detail=overviewMetricRoute(),result=chartDetail,inDialog=false){
 if(!detail)return box('Overview metric','<p>Choose a metric from Overview.</p>'+link('dashboard','Back to Overview'));
 const {key,from,to,page,label,rate,timed}=detail;
 const back=inDialog?'':'<a class="btn" href="#dashboard">Back to Overview</a>';
 if(!result)return back+nos('Loading metric details.');
 const {data,known}=result;
 const pager=(label,target)=>inDialog?action('overviewMetricPage',label,'data-id="'+target+'"'):'<a class="btn" href="'+metricPath(key,from,to,target)+'">'+label+'</a>';
 const pagination=more=>'<div class="row metric-pages">'+(page?pager('Previous',page-1):'')+'<span>Page '+(page+1)+'</span>'+(more?pager('Next',page+1):'')+'</div>';
 if(known){
  const list=known.slice(page*50,(page+1)*50).map(w=>{
   const p=projectsList.find(project=>project.id===w.project_id);
   return [w.name,w.projects?.name||p?.name,metricPlatform(p?.provider),w.enabled?'Enabled':'Disabled'];
  });
  return back+box(label,'<p>'+known.length+' known workflows across the workspace.</p>'+recordTable(['Workflow','Project','Platform','State'],list)+pagination(known.length>(page+1)*50));
 }
 const matches=data.outcomes.reduce((total,r)=>total+Number(r.runs),0);
 const {counts}=data;
 const rateValue=n=>data.total?pct(n/data.total):'&mdash;';
 const runStats=[['Total runs',data.total],['Successful',counts.successful],['Failed',counts.failed],['Running',counts.running],['Cancelled',counts.cancelled],['Queued',counts.queued],['Success rate',rateValue(counts.successful)],['Failure rate',rateValue(counts.failed)]];
 const timingStats=[['Total duration',secs(data.percentiles.total_duration)],['Average runtime',secs(data.percentiles.average)],['P95 runtime',secs(data.percentiles.p95)],['P50 runtime',secs(data.percentiles.p50)]];
 const outcomes='<div class="grid g4">'+runStats.map(([name,value])=>stat(name,value)).join('')+'</div>';
 const timing='<div class="grid g4">'+timingStats.map(([name,value])=>stat(name,value)).join('')+'</div>';
 const summary=timed?matches+' runs with recorded duration':rate?matches+' of '+data.total+' runs':key==='all'?'':matches+' matching runs';
 const details='<p>'+from+' to '+to+' UTC'+(summary?' &middot; '+summary:'')+'</p>'+(timed?timing+outcomes:outcomes);
 const executions=data.runs.length?'<div class="wraptable"><table><thead><tr><th>Workflow / Run</th><th>Project</th><th>Platform</th><th>Project state</th><th>Outcome</th><th>Started</th><th>Runtime</th></tr></thead><tbody>'+
  data.runs.slice(0,50).map(r=>'<tr><td>'+runInspectorButton(r,r.pipeline+' - '+r.external_id)+'</td><td>'+safe(r.project_name)+'</td><td>'+safe(metricPlatform(r.provider))+'</td><td>'+safe(r.project_status)+'</td><td>'+badge(r.status)+'</td><td>'+safe(format(r.started_at))+'</td><td>'+secs(r.duration_s)+'</td></tr>').join('')+'</tbody></table></div>':nos('No matching runs in this date range.');
 const groups=rows=>recordTable(['Group','Runs','Average runtime'],rows.map(r=>[r.label,r.runs,secs(r.average)]));
 const byProject=box('By project',recordTable(['Project','Platform','Project state','Runs','Average runtime'],data.projects.map(r=>[r.label,metricPlatform(r.provider),r.project_status,r.runs,secs(r.average)])));
 const byStatus=box('By status',groups(data.outcomes));
 const runDetails=box('Run details',executions+pagination(data.runs.length>50));
 return back+details+(timed?box('By stage',groups(data.stages))+byProject+byStatus+runDetails:runDetails+byProject+byStatus);
}
function overviewImportStatus(matches){
 if(!overviewContext)return '';
 const c=overviewContext;
 const imported=Number(c.imported),inRange=Number(c.in_range),pending=Number(c.pending);
 const text=matches+' shown &middot; '+inRange+' in date range before workflow filters &middot; '+imported+' imported across the workspace.';
 const actionLinks=[];
 let detail='';
 if(pending){
  detail=pending+' repository imports are queued or processing. Counts can increase as runs arrive.';
  actionLinks.push(link('sync','Check synchronization'));
 }
 if(!matches&&inRange){
  detail='The saved workflow filter hides all runs in this date range.';
  actionLinks.push(action('showAllImportedRuns','Show all imported workflows'));
 }else if(!matches&&imported&&!inRange){
  detail='The imported runs fall outside this date range.';
  if(c.latest)actionLinks.push(action('showLatestImportedRuns','Show latest imported runs'));
 }else if(!imported&&!pending){
  detail='No run records have been imported. A completed repository import may contain zero runs if the provider returned no executions.';
  actionLinks.push(link('sync','Check synchronization'));
 }
 return '<section class="card overview-import-status"><p>'+text+'</p>'+(detail?'<p>'+detail+'</p>':'')+(actionLinks.length?'<div class="row">'+actionLinks.join('')+'</div>':'')+'</section>';
}
function overviewPage(){
 const sum=k=>daily.reduce((a,r)=>a+Number(r[k]),0);
 const byDay=new Map(daily.map(r=>[r.day,r])),days=[];
 for(let t=Date.parse(start);t<=Date.parse(end)&&days.length<367;t+=864e5){const day=new Date(t).toISOString().slice(0,10);days.push({day,total:0,...byDay.get(day)});}
 return '<div class="row toolbar"><h2>Pipeline activity</h2><span class="sp"></span><select aria-label="Date range" id="range">'+[[1,'Today'],[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 90 days'],[0,'Custom dates']].map(([n,t])=>option(String(n),t,String(range))).join('')+'</select></div>'+(range===0?'<form id="dates"><label>From<input type=date name=start value="'+start+'" required></label><label>Through<input type=date name=end value="'+end+'" required></label><button class="btn">Apply</button></form>':'')+
 '<div class="grid g4">'+chartMetric('Total runs',user?sum('total'):'—','all')+chartMetric('Successful',user?sum('successful'):'—','success')+chartMetric('Failed',user?sum('failed'):'—','failed')+chartMetric('Running',user?sum('running'):'—','running')+chartMetric('Cancelled',sum('cancelled'),'cancelled')+chartMetric('Known workflows',workflows.length,'workflows')+chartMetric('Success rate',sum('total')?(100*sum('successful')/sum('total')).toFixed(1)+'%':'—','success-rate')+chartMetric('Failure rate',sum('total')?(100*sum('failed')/sum('total')).toFixed(1)+'%':'—','failure-rate')+'</div>'+overviewImportStatus(sum('total'))+box('Daily pipeline activity',activityPlot(days))+selectedOverviewDay(overviewDay)+overviewRepositories()+box('Recent runs',runTable(rows.slice(0,5)))+workflowPage();
}
const githubRepos={rows:[],selected:new Map(),next:1,done:false,query:'',page:0,count:200,progress:'',selectedOnly:false};
const githubPageSize=25;
function matchingGitHubRepos(){
 const query=githubRepos.query.toLowerCase();
 return githubRepos.rows.filter(r=>[r.name,r.description,r.branch].some(v=>String(v||'').toLowerCase().includes(query)));
}
function githubRepositoryPicker(){
 const state=githubRepos,results=state.selectedOnly?[...state.selected.values()]:matchingGitHubRepos(),visible=results.slice(state.page*githubPageSize,(state.page+1)*githubPageSize);
 const loaded=state.rows.length,selected=state.selected.size;
 const rowMarkup=visible.map(r=>'<label class="github-repo-row"><input type="checkbox" name="github-repo" value="'+safe(r.external_id)+'" '+(state.selected.has(r.external_id)?'checked':'')+'><span><strong>'+safe(r.name)+'</strong>'+(r.description?'<small>'+safe(r.description)+'</small>':'')+(r.branch?'<small>Default branch: '+safe(r.branch)+'</small>':'')+'</span></label>').join('');
 return box('Select GitHub repositories','<div class="github-picker-controls">'+
  '<form id="github-repo-search"><label>Repository or owner name<input name="query" type="search" maxlength="150" value="'+safe(state.query)+'" placeholder="Search repositories"></label><button class="btn">Search</button></form>'+
  '<form id="github-repo-bulk"><label>Number to select<input name="count" type="number" min="1" max="5000" required value="'+state.count+'"></label><button class="btn">Select first N matches</button></form></div>'+
  '<p id="github-selection-status" role="status">'+(state.progress?safe(state.progress):selected+' selected &middot; '+results.length+' '+(state.query?'matches':'repositories loaded')+(state.query?' &middot; '+loaded+' checked':'')+(state.done?'':' &middot; More results may be available'))+'</p>'+
  '<div class="row">'+action('github-repo-view',state.selectedOnly?'Show all matches':'Review selected')+
  (!state.selectedOnly&&visible.length?action('github-repo-page-all','Select this page'):'')+(selected?action('github-repo-clear','Clear selection'):'')+'</div>'+
  (visible.length?'<div class="github-repo-list">'+rowMarkup+'</div>':nos(state.selectedOnly?'No repositories selected.':'No repositories match the search.'))+
  '<div class="row github-repo-footer">'+(state.page?action('github-repo-prev','Previous'):'')+'<span>Page '+(state.page+1)+'</span>'+
  ((state.page+1)*githubPageSize<results.length||(!state.selectedOnly&&!state.done)?action('github-repo-next','Next'):'')+
  action('github-repo-import','Import selected ('+selected+')',!selected||busy?'disabled':'')+'</div>');
}
async function fetchGitHubPage(){
 const state=githubRepos,page=state.next;
 const batch=await api('connect/github/repos?'+new URLSearchParams({page:String(page),size:'100'}));
 const known=new Set(state.rows.map(r=>r.external_id));
 state.rows.push(...batch.filter(r=>!known.has(r.external_id)).map(r=>({...r,page})));
 state.next++;
 state.done=batch.length<100;
}
function setGitHubProgress(text){
 githubRepos.progress=text;
 const status=document.querySelector('#github-selection-status');
 if(status)status.textContent=text;
}
async function findGitHubMatches(minimum){
 const state=githubRepos;
 while(!state.done&&matchingGitHubRepos().length<minimum&&route==='connectors'){
  setGitHubProgress('Searching GitHub: '+state.rows.length+' repositories checked...');
  await fetchGitHubPage();
 }
 state.progress='';
}
async function importGitHubSelection(){
 const {selected}=githubRepos;
 const total=selected.size;
 if(!total)return;
 const groups=new Map();
 for(const repo of selected.values()){
  if(!groups.has(repo.page))groups.set(repo.page,[]);
  groups.get(repo.page).push(repo.external_id);
 }
 setGitHubProgress('Queuing 0 of '+total+' repositories...');
 let queued=0;
 try{
  for(const [page,ids] of groups)for(let offset=0;offset<ids.length;offset+=24){
   const batch=ids.slice(offset,offset+24);
   const result=await api('connect/github/sync',{ids:batch,page,size:100,defer:true});
   for(const id of batch)selected.delete(id);
   queued+=result.queued;
   setGitHubProgress('Queued '+queued+' of '+total+' repositories...');
  }
  notice=queued+' repositories saved. Open Overview to see imported repositories and runs.';
 }catch(error){
  throw Error((queued?queued+' repositories queued. ':'')+error.message);
 }finally{
  githubRepos.progress='';
  if(queued)scheduleImportProgress();
 }
}
function connectorsPage(){
 const rows=catalog.map(([id,name,mark,desc,color])=>{const conn=connections.find(x=>x.provider===id),enabled=capabilities.connectors?.[id],implemented=true;
 return '<article class="card conn"><div class="row"><span class="provider '+color+'">'+(brandPaths[id]?'<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="'+brandPaths[id]+'"></path></svg>':mark)+'</span><span class="sp"></span>'+badge(conn?'Connected':enabled?'Available':implemented?'Setup required':'Unavailable')+'</div><h2>'+name+'</h2><p>'+desc+'</p>'+(conn?'<small>'+safe(conn.account)+' · Last sync '+format(conn.last_sync_at)+'</small><div class="row">'+(['github','gitlab','bitbucket','jenkins','azure'].includes(id)?action('discover','Select repositories','data-p="'+id+'"'):'')+(id==='github'&&enabled?action('switchGithub','Change GitHub account'):'')+(id==='github'&&enabled?action('manageGithub','Grant repository management'):'')+action('disconnect','Disconnect','data-p="'+id+'"')+'</div>':implemented?action(enabled&&user?(['jenkins','redis','docker','circleci','kubernetes'].includes(id)?'guided':'connect'):'setup',enabled&&user?'Connect':enabled?'Sign in to connect':'View setup','data-p="'+id+'"'):'<small>Adapter pending</small>')+'</article>';}).join('');
 const list=provider==='github'?githubRepositoryPicker():provider?box('Select repositories · '+provider,'<form id="repos"><div class="stack">'+(repositories.length?'<label class="inline"><input type="checkbox" data-repo-all>Select all on this page</label>':'')+''+(repositories.length?repositories.map(r=>'<label class="inline"><input type="checkbox" name="repo" value="'+safe(r.external_id)+'">'+safe(r.name)+'</label>').join(''):'No accessible repositories on this page.')+'</div><div class="row">'+(repoPage>1?action('repo-prev','Previous','type=button'):'')+(repositories.length===30?action('repo-next','Next','type=button'):'')+'<button class="btn pri">Import selected</button></div></form>'):'';
 return (guided?box('Validate '+guided,'<form id=guided><label>Username, if required<input name=username autocomplete=off></label><label>Provider credential<input name=token type=password autocomplete=off required></label><button class="btn pri">Test and connect</button></form>'):'')+'<p class="intro">'+(connections.length?connections.length+' authorized connection(s).':'No platforms connected. Connect GitHub, Jenkins or another supported provider to get started.')+'</p>'+link('dashboard','View imported repositories in Overview')+list+'<div class="tiles">'+rows+'</div>'+box('Synchronization queue',jobs.length?jobs.map(j=>metric(safe(j.repo),safe(j.state)+' &middot; '+Number(j.workflows)+' workflows &middot; '+Number(j.runs)+' runs'+(j.last_error?' &middot; '+safe(j.last_error):''))).join(''):nos('No sync jobs recorded.'));
}
let runSummary={};
function runsPage(){
 const stats=box('Filtered run results','<div class="baseline-metrics">'+successGauge(runSummary.successful||0,(runSummary.successful||0)+(runSummary.failed||0))+'<div class="baseline-stats">'+stat('Matching runs',Number(runSummary.total||0))+stat('Successful',Number(runSummary.successful||0))+stat('Failed',Number(runSummary.failed||0))+'</div></div>');
 return '<form id="runFilters" class="pipeline-filter">'+projectSelect(projectFilter,true)+'<label>Pipeline<input name=q value="'+safe(term)+'"></label><label>Outcome<select name=status>'+option('','All outcomes',status)+options(['success','failed','cancelled','queued','running'],status)+'</select></label><label>Sort by<select name=sort>'+[['date','Newest'],['duration','Longest duration'],['status','Status']].map(([k,v])=>option(k,v,runSort)).join('')+'</select></label><label>UTC date<input type=date name=day value="'+safe(day)+'"></label><button class="btn pri">Run filters</button></form>'+stats+box('Execution history',runTable(rows.slice(0,50))+'<div class="row">'+(page?action('prev','Previous'):'')+'<span>Page '+(page+1)+'</span>'+(rows.length>50?action('next','Next'):'')+'</div>');
}
function detailPage(){
 if(!details)return nos('Run unavailable.');
 const r=details;
 return box(r.pipeline+' · '+r.external_id,[['Outcome',r.status],['Project',r.projects?.name],['Branch',r.branch],['Commit',r.commit_sha],['Triggered by',r.actor],['Trigger',r.trigger_type],['Started',format(r.started_at)],['Ended',format(r.ended_at)],['Duration',secs(r.duration_s)]].map(([l,v])=>metric(l,safe(v??'—'))).join(''))+box('Execution evidence',Object.entries(r.stages||{}).filter(([,v])=>v!==null).map(([s,v])=>metric(safe(s),secs(v))).join('')+'<p>Test failures '+safe(r.test_failures??'unknown')+' · Deployment errors '+safe(r.deploy_errors??'unknown')+'</p>'+(r.source_url&&/^https:\/\//.test(r.source_url)?'<a class="btn" rel="noopener noreferrer" target="_blank" href="'+safe(r.source_url)+'">Open provider run and logs ↗</a>':'<p>No provider log link is available for this run.</p>'));
}
let detailDialog=null,projectHistoryCounts=new Map();
function showWorkspaceDetail(title,body){
 if(!detailDialog){
  detailDialog=document.createElement('dialog');
  detailDialog.className='workspace-detail-dialog';
  detailDialog.addEventListener('close',()=>{detailDialog.remove();detailDialog=null;},{once:true});
  document.body.append(detailDialog);
 }
 detailDialog.innerHTML='<header class="overview-dialog-header"><h2 id="workspace-detail-title">'+safe(title)+'</h2><form method="dialog"><button class="btn">Close</button></form></header><div class="workspace-detail-body">'+body+'</div>';
 detailDialog.setAttribute('aria-labelledby','workspace-detail-title');
 if(!detailDialog.open)detailDialog.showModal();
}
async function openImportDetails(provider,page=0){
 const rows=await api('import/details?'+new URLSearchParams({provider,page:String(page)}));
 const body=rows.slice(0,50).map(r=>'<article class="card"><h3>'+safe(r.name)+'</h3><p>'+safe(r.state||(provider==='file'?'Imported file':'No sync recorded'))+' &middot; '+Number(r.runs)+' runs'+(r.phase?' &middot; '+safe(r.phase):'')+'</p>'+
  (r.branch?'<p>Branch '+safe(r.branch)+'</p>':'')+(r.description?'<p>'+safe(r.description)+'</p>':'')+
  (r.available_at&&['done','failed'].includes(r.state)?'<p>Last sync '+safe(format(r.available_at))+'</p>':'')+
  (r.last_error?'<p>'+safe(r.last_error)+'</p>':'')+
  action('importRepositoryRuns','View run logs','data-id="'+safe(r.id)+'" data-p="'+safe(provider)+'"')+'</article>').join('');
 const nav='<div class="row">'+(page?action('importDetails','Previous','data-p="'+safe(provider)+'" data-page="'+(page-1)+'"'):'')+
 (rows.length>50?action('importDetails','Next','data-p="'+safe(provider)+'" data-page="'+(page+1)+'"'):'')+'</div>';
 showWorkspaceDetail(metricPlatform(provider)+' import details',(body||nos('No imported repositories on this platform.'))+nav);
}
async function openProjectHistory(id,days=30){
 const project=projectsList.find(p=>p.id===id);
 if(!project)return;
 const end=today(),start=new Date(Date.parse(end)-(days-1)*864e5).toISOString().slice(0,10);
 const series=await api('activity?'+new URLSearchParams({start,end,project:id}));
 const max=Math.max(1,...series.map(r=>r.total));
 const bars=series.map(r=>'<div class="history-day"><strong>'+safe(r.day)+'</strong><div class="history-track"><span style="width:'+100*r.successful/max+'%"></span><span style="width:'+100*r.failed/max+'%"></span></div><small>'+Number(r.successful)+' successful &middot; '+Number(r.failed)+' failed</small></div>').join('');
 const success=series.reduce((n,r)=>n+Number(r.successful),0),failure=series.reduce((n,r)=>n+Number(r.failed),0);
 showWorkspaceDetail(project.name+' run history','<div class="row">'+[7,30,90].map(n=>action('projectRunHistory',n+' days','data-id="'+safe(id)+'" data-days="'+n+'" aria-pressed="'+(n===days)+'"')).join('')+'</div>'+
 successGauge(success,success+failure)+(success+failure?'<p>'+pct(failure/(success+failure))+' failed</p>':'')+(bars||nos('No runs in this period.'))+action('history','Open pipeline runs','data-id="'+safe(id)+'"'));
}
function projectPage(custom){
 if(!projectsList.length)return box('Projects',nos('No projects imported yet.',link('connectors','Browse connectors')));
 const cards=items=>'<div class="main-projects">'+items.map((p,i)=>{
  const {successful=0,failed=0}=projectHistoryCounts.get(p.id)||{};
  const total=successful+failed;
  const outcome=total?'<div class="project-outcomes"><progress max="1" value="'+successful/total+'" aria-label="Success rate"></progress><small>'+pct(successful/total)+' successful &middot; '+pct(failed/total)+' failed</small></div>':'<p>No successful or failed runs recorded.</p>';
  const platform=catalog.find(([id])=>id===p.provider)?.[1]||(p.provider==='file'?'File import':p.provider);
  return '<article class="project-row main-project" draggable=true data-id="'+safe(p.id)+'"><div class="main-project-title"><div><h3>'+safe(p.name)+'</h3><p>'+(p.pinned?'Pinned &middot; ':'')+safe(platform)+' &middot; '+(p.monitored?'Monitoring on':'Monitoring paused')+'</p></div>'+badge(p.status)+'</div>'+
   (p.description?'<p class="main-project-description">'+safe(p.description)+'</p>':'')+
   (custom?'':outcome)+
   '<div class="main-project-fields"><label>Priority<select data-priority="'+safe(p.id)+'">'+options(['Critical','High','Medium','Low'],p.priority)+'</select></label><label>Project status<select data-state="'+safe(p.id)+'">'+options(['Active','Paused','Rollback Required','Archived'],p.status)+'</select></label></div>'+
   '<div class="row main-project-actions">'+action(custom?'history':'projectRunHistory','Run history','data-id="'+safe(p.id)+'"')+
   (custom?action('monitor',p.monitored?'Pause monitoring':'Enable monitoring','data-id="'+safe(p.id)+'"'):action('pin',p.pinned?'Unpin':'Pin','data-id="'+safe(p.id)+'"'))+
   action('review','Mark reviewed','data-id="'+safe(p.id)+'"')+action('up','Move up','data-id="'+safe(p.id)+'" '+(!i?'disabled':''))+'</div></article>';
 }).join('')+'</div>';
 if(custom)return box('Monitoring selections',cards(projectsList));
 const pinned=projectsList.filter(p=>p.pinned);
 const unpinned=projectsList.filter(p=>!p.pinned);
 return box('Projects','<h3>Pinned</h3>'+(pinned.length?cards(pinned):nos('No pinned projects.'))+
  '<h3>Unpinned</h3>'+(unpinned.length?cards(unpinned):nos('All projects are pinned.')));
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
 if(user)return box('Signed in',(user.name?metric('Name',safe(user.name)):'')+metric('Account',safe(user.email))+metric('GitHub sign-in',user.githubLinked?'Connected':'Not connected')+(!user.githubLinked&&capabilities.githubLoginEnabled?action('githubLink','Connect GitHub account'):'')+metric('Google sign-in',user.googleLinked?'Connected':'Not connected')+(user.googleLinked?'':action('googleLink','Connect Google account'))+action('logout','Sign out')+'<form id=password><label>New password<input type=password autocomplete=new-password name=password minlength=8 required></label><button class="btn">Update password</button></form>');
 const login=authMode==='login',recover=authMode==='recover';
 if(recover&&!capabilities.recoveryEmailEnabled)return '<section class="auth-panel"><div class="eyebrow"><span aria-hidden="true">—</span> ACCOUNT</div><h1>Password recovery</h1><p>Email recovery is unavailable for this workspace. If you are signed in on another tab or device, open Account, enter a new password and choose Update password. Otherwise, contact your workspace administrator to enable reset emails.</p><div class="auth-switch"><button type="button" data-auth-mode="login">Back to sign in</button></div></section>';
 const heading=login?'Sign in':recover?'Reset your password':'Create an account';
 const description=login?'Access your workspace to track runs and investigate failures.':recover?'Enter your account email to receive a reset link.':'Enter a new email address and a password of at least 8 characters to create your account and open Connectors.';
 const password=recover?'':`<div class="auth-field"><div class="auth-label-row"><label for="auth-password">Password</label>${login?'<button type="button" data-auth-mode="recover">Forgot password?</button>':''}</div><div class="auth-password"><input id="auth-password" name="password" type="password" autocomplete="${login?'current-password':'new-password'}" ${login?'':'minlength="8"'} required><button type="button" data-toggle-password aria-controls="auth-password">Show</button></div></div>`;
 return `<section class="auth-panel"><div class="eyebrow"><span aria-hidden="true">—</span> WORKSPACE ACCESS</div><h1>${heading}</h1><p>${description}</p><div id="notice" role="status">${safe(notice)}</div>
 <form id="auth">${!login&&!recover?'<div class="auth-field"><label for="auth-name">Name</label><input id="auth-name" name="name" autocomplete="name" maxlength="100" required></div>':''}<div class="auth-field"><label for="auth-email">Email address</label><input id="auth-email" name="email" type="email" autocomplete="email" value="${safe(authEmail)}" placeholder="you@company.com" required></div>${password}
 <button class="btn pri auth-submit" value="${authMode}" ${busy?'disabled':''}>${login?'Sign in':recover?'Send reset link':'Create account'}</button></form>
 ${!recover&&(capabilities.googleEnabled||capabilities.githubLoginEnabled)?'<div class="auth-divider">or</div><div class="auth-providers">'+(capabilities.googleEnabled?'<button class="btn auth-google" data-act="google">Continue with Google</button>':'')+(capabilities.githubLoginEnabled?'<button class="btn auth-google" data-act="githubLogin">Continue with GitHub</button>':'')+'</div>':''}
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
 const platform=projectsList.find(p=>p.id===details.project_id)?.provider;
 if(!['github','jenkins','gitlab'].includes(platform))return box('Provider logs','<p>Open the provider run above to see logs available on that platform.</p>');
 const base=action('logs','Load provider logs');
 if(!logData)return box('Provider logs','<p>Load logs directly from the connected '+safe((catalog.find(([key])=>key===platform)?.[1]||platform))+' account.</p>'+base);
 if(logData.jobs)return box('Available jobs',logData.jobs.map(j=>action('jobLog',safe(j.name)+' · '+safe(j.status),'data-job="'+safe(j.id)+'"')).join(' ')||'No retained jobs.');
 const lines=logData.text.split(/\r?\n/),severity=l=>/error|failed|fatal/i.test(l)?'error':/warn/i.test(l)?'warning':'info',match=lines.filter(l=>(logLevel==='all'||severity(l)===logLevel)&&l.toLowerCase().includes(logQuery.toLowerCase()));
 const patterns=[['Compilation',/compilation (failed|error)|error TS[0-9]+:/i],['Test failure',/assertionerror|tests? failed/i],['Dependency resolution',/unable to resolve dependency|ERESOLVE/i],['Configuration',/invalid configuration|invalid yaml/i],['Infrastructure',/runner system failure|agent offline/i],['Network',/ECONNRESET|ENETUNREACH/],['Authorization',/permission denied|unauthorized/i],['Resource exhaustion',/out of memory|no space left on device/i],['Deployment',/rollout failed|deployment failed/i],['Timeout',/timed out|deadline exceeded/i]];
 const evidence=patterns.map(([label,re])=>[label,lines.find(l=>re.test(l))]).filter(([,l])=>l);
 const causes=evidence.length?box('Possible failure causes',evidence.map(([label,l])=>'<h3>'+label+'</h3><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+safe(l.slice(0,400))+'</pre>').join('')):box('Failure evidence','<p>No recognized cause in the retrieved excerpt.</p>');
 return causes+box('Execution log',base+'<form id=logfilter><label>Level<select name=level>'+options(['all','error','warning','info'],logLevel)+'</select></label><label>Search log<input name=query value="'+safe(logQuery)+'"></label><button class=btn>Search</button></form><p>'+match.length+' matching lines · showing first 500'+(logData.truncated?' · provider excerpt limited to 512 KB':'')+'</p><pre style="max-height:420px;overflow:auto;background:var(--bg);padding:14px">'+match.slice(0,500).map(l=>'<span style="color:'+(/error|failed|fatal/i.test(l)?'var(--bad)':/warn/i.test(l)?'var(--warn)':'inherit')+'">'+safe(l)+'</span>').join('\n')+'</pre>'+action('downloadLog','Download retrieved log')+' '+action('copyLog','Copy retrieved log'));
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
 const query=workflowSearch.trim().toLowerCase();
 return workflows.filter(w=>(!workflowProject||w.project_id===workflowProject)&&(w.name+' '+w.projects.name).toLowerCase().includes(query));
}
function workflowPage(){
 if(!workflows.length)return box('Monitored workflows',nos('No workflows imported yet.',link('connectors','Browse connectors')));
 const filtered=matchingWorkflows(),chosen=new Set(selection),last=Math.max(0,Math.ceil(filtered.length/50)-1);
 workflowPageIndex=Math.min(workflowPageIndex,last);
 const visible=filtered.slice(workflowPageIndex*50,(workflowPageIndex+1)*50);
 const profiles='<form id="selection-profile"><label>Profile name<input name="name" maxlength="80" value="'+safe(activeProfile)+'" required></label><button class="btn">Save named profile</button></form>'+
 (profileNames.length?'<label>Saved profiles<select id="profile-choice">'+option('','Choose a profile','')+profileNames.map(n=>option(n,n,activeProfile)).join('')+'</select></label>'+action('deleteProfile','Delete profile',activeProfile?'':'disabled'):'');
 const filters='<form id="workflow-filter"><label>Repository<select name="project">'+option('','All repositories',workflowProject)+[...new Map(workflows.map(w=>[w.project_id,w.projects.name]))].map(([id,name])=>option(id,name,workflowProject)).join('')+'</select></label><label>Search workflows<input type="search" id="workflow-query" name="query" placeholder="Workflow or repository name" value="'+safe(workflowSearch)+'"></label><button class="btn" type="button" data-act="clearWorkflowFilters">Clear filters</button></form>';
 const controls='<div class="row"><label>Limit slider<input id="capacity-slider" type="range" min="0" max="3000" value="'+capacity+'"></label><label>Selection limit<input type="number" id="capacity" min="0" max="3000" list="limits" value="'+capacity+'"></label><datalist id="limits">'+[50,200,500,1000,2000,3000].map(n=>'<option value="'+n+'">').join('')+'</datalist>'+action('bulkSelect','Select matching workflows')+action('clearSelection','Clear selection')+action('saveSelection','Save customization')+action('resetSelection','Reset customization')+'</div>';
 const runnable=workflows.filter(w=>chosen.has(w.id)&&w.enabled).length;
 const runSelected=route==='customize'?'<div class="row"><button class="btn pri" type="submit" form="batch" '+(runnable<1||runnable>50?'disabled':'')+'>Run selected workflows'+(runnable?' ('+runnable+')':'')+'</button><small>Select 1 to 50 enabled workflows to review and confirm execution.</small></div>':'';
 const items=visible.map(w=>'<div class="project-row row"><label class="inline"><input type="checkbox" data-wf="'+w.id+'" '+(chosen.has(w.id)?'checked':'')+'>'+safe(w.name)+'</label><small>'+safe(w.projects.name)+'</small><span class="sp"></span>'+(route==='dashboard'?'':w.enabled?execBtn('dispatch',w.id,w.projects.name+' / '+w.name):'Disabled')+'</div>').join('');
 return (route==='customize'?box('Monitoring profiles',profiles):'')+box('Monitored workflows','<p>'+workflows.filter(w=>chosen.has(w.id)).length+' selected · '+workflows.length+' available</p>'+filters+controls+runSelected+(items||'<p>No matching workflows.</p>')+(last?'<div class="row">'+action('wfPrev','Previous',workflowPageIndex?'':'disabled')+' Page '+(workflowPageIndex+1)+' of '+(last+1)+' '+action('wfNext','Next',workflowPageIndex<last?'':'disabled')+'</div>':''));
}
function executionPage(showForm=true){
 const form=showForm&&workflows.length?'<form id=batch><label>Dispatch time (blank for now)<input type=datetime-local name=when></label><label>Concurrent dispatch requests<input type=number min=1 max=4 value=1 name=concurrency required></label><button class=btn>Review selected executions</button></form>':'';
 return box('Execution queue',form+(executionQueue.length?executionQueue.map(r=>metric(safe(r.pipelines.name),safe(r.state)+' · '+format(r.execution_batches.scheduled_at))).join(''):'<p>No executions queued.</p>'));
}
let inactivityRules=[],inactivityWorkflows=[];
function inactivityPanel(){
 const workflowOptions=option('','Choose a workflow','')+inactivityWorkflows.map(w=>option(w.id,(w.projects?.name||'Repository')+' / '+w.name,'')).join('');
 const rows=inactivityRules.map(r=>'<li><strong>'+safe(r.name)+'</strong> <span>'+safe(r.project)+' &middot; '+Number(r.days)+' days</span> '+action('removeInactivity','Remove','data-id="'+safe(r.id)+'"')+'</li>').join('');
 return box('Important workflow alerts','<p>Choose when to be notified after a workflow stops running. Enable a delivery channel under Inactivity alerts. Automated checks run when the workspace scheduler is active.</p>'+
  '<form class="pipeline-filter" id="inactivity-rule"><label>Important workflow<select name="workflow" required>'+workflowOptions+'</select></label><label>Inactivity threshold<select name="days"><option value="90">90 days</option><option value="180">180 days</option><option value="custom">Custom</option></select></label><label hidden>Days without a run<input name="customDays" type="number" min="1" max="3650" step="1" required disabled></label><button class="btn">Save alert</button></form>'+
  (rows?'<ul class="prediction-list">'+rows+'</ul>':'<p>No workflow alerts configured.</p>')+action('checkInactivity','Check inactivity now'));
}
let workspaceChatOpen=false,workspaceChatBusy=false;
const workspaceMessages=[];
function chatMarkup(){
 return '<div class="workspace-chat"><button type="button" class="btn chat-launcher" data-act="toggleWorkspaceChat" aria-label="Workspace assistant" aria-expanded="'+workspaceChatOpen+'"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.7-3.7A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 11.5h1m2.5 0h1m2.5 0h1"/></svg></button>'+
  (workspaceChatOpen?'<section class="card chat-panel" aria-label="Workspace assistant"><header><h2>Workspace assistant</h2>'+action('toggleWorkspaceChat','Close')+'</header>'+
  '<div class="chat-messages" aria-live="polite">'+(workspaceMessages.length?workspaceMessages.map(m=>'<article class="chat-'+m.role+'"><strong>'+(m.role==='user'?'You':'Workspace assistant')+'</strong><p>'+safe(m.answer)+'</p>'+
   (m.records?.length?'<ul>'+m.records.map(r=>'<li><a href="#run/'+safe(r.id)+'">'+safe(r.project)+' / '+safe(r.pipeline)+'</a></li>').join('')+'</ul>':'')+
   (m.route?'<a href="#'+safe(m.route)+'">Open '+safe(nav[m.route]?.[0]||'details')+'</a>':'')+'</article>').join(''):'<p>Ask about runs, failures, logs, or dormant workflows.</p>')+'</div>'+
  '<form id="workspace-chat-form"><label>Ask about your workspace<input name="question" maxlength="500" required autocomplete="off" placeholder="Show recent failures"></label><button class="btn pri" '+(workspaceChatBusy?'disabled':'')+'>Send</button></form></section>':'')+'</div>';
}
function updateWorkspaceChat(focus=false){
 const chat=document.querySelector('.workspace-chat');
 if(!chat)return;
 chat.outerHTML=chatMarkup();
 const messages=document.querySelector('.chat-messages');
 if(messages)messages.scrollTop=messages.scrollHeight;
 if(focus)document.querySelector('#workspace-chat-form input')?.focus();
}
async function askWorkspace(question){
 if(workspaceChatBusy||!question)return;
 workspaceMessages.push({role:'user',answer:question});workspaceChatBusy=true;updateWorkspaceChat();
 try{workspaceMessages.push({role:'assistant',...await api('assistant',{question})});}
 catch(error){workspaceMessages.push({role:'assistant',answer:error.message});}
 finally{workspaceChatBusy=false;updateWorkspaceChat(true);}
}
function notificationsPage(){
 const gmail=connections.some(c=>c.provider==='gmail'),telegram=connections.some(c=>c.provider==='telegram');
 const telegramForm=telegram?'':'<details><summary>Connect your Telegram bot</summary><p>Open your bot in Telegram and press Start first.</p><form id="telegram-connect"><label>Bot token<input name="token" type="password" autocomplete="off" required></label><label>Private chat ID<input name="chat" inputmode="numeric" required></label><button class="btn pri">Connect Telegram</button></form></details>';
 return box('Delivery channels','<div class="row">'+(gmail?action('disconnect','Disconnect Gmail','data-p="gmail"'):action(capabilities.connectors?.gmail?'connect':'setup','Continue with Gmail','data-p="gmail"'))+(telegram?action('testTelegram','Send test message')+action('unlinkTelegram','Disconnect Telegram'):capabilities.telegramEnabled?action('telegram','Link Telegram chat'):'')+'</div>'+telegramForm+'<p>Saving preferences updates which events send alerts. Send a test message to check Telegram delivery.</p><form id=notifications>'+['failure','review','dormant'].map(k=>'<fieldset><legend>'+(k==='failure'?'Pipeline failures':k==='review'?'Unreviewed projects':'Inactivity alerts')+'</legend>'+['gmail','telegram'].map(c=>'<label class=inline><input type=checkbox name="'+k+'" value="'+c+'" '+(channels[k]?.includes(c)?'checked':'')+'>'+c+'</label>').join('')+'</fieldset>').join('')+'<button class="btn pri">Save preferences</button></form>')+inactivityPanel()+box('Notification history',notes.length?notes.map(n=>'<div class=project-row><b>'+safe(n.title)+'</b><p>'+safe(n.detail||'')+' · '+format(n.created_at)+'</p>'+(n.read_at?'Read':action('readNote','Mark read','data-id="'+n.id+'"'))+'</div>').join(''):nos('No notifications recorded.'));
}
let importSummary=[];
function importsPage(){
 const platforms=[...catalog,['file','File import','FL','','blue']];
 const rows=platforms.map(([id,name,mark,,color])=>{
  const counts=importSummary.find(row=>row.provider===id)||{};
  const icon=brandPaths[id]?'<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="'+brandPaths[id]+'"></path></svg>':mark;
  return '<article class="card conn import-platform"><div class="row"><span class="provider '+color+'">'+icon+'</span></div><h2>'+safe(name)+'</h2>'+
   metric(id==='file'?'Uploads with runs':'Repositories with runs',Number(counts.with_runs||0))+
   (id==='file'?'':metric('Imported repositories without runs',Number(counts.without_runs||0)))+
   '<p>'+Number(counts.imported||0)+' imported &middot; '+Number(counts.pending||0)+' in progress &middot; '+Number(counts.failed||0)+' failed</p>'+action('importDetails','View import details','data-p="'+safe(id)+'" aria-haspopup="dialog"')+'</article>';
 }).join('');
 const overview=box('Imports by platform','<div class="tiles">'+rows+'</div>');
 return overview+box('Import pipeline telemetry','<form id=import><label>Pipeline name<input name=name required maxlength=80></label><label>CSV, JSON or JSON Lines<input type=file name=file required></label><button class="btn pri">Import runs</button></form><p>Include id, started_at, status and duration_s. Optional stage times are checkout_s, build_s, test_s and deploy_s. Imports are stored in your workspace database.</p>');}
let runSort='date',logLevel='all';
let workflowSummary=[],auditEntries=[],dormantDays=30;
function ageDays(date){return Math.floor((Date.now()-Date.parse(date))/86400000);}
function recordTable(headers,records){
 if(!records.length)return nos('No matching records.');
 return '<div class="wraptable"><table><thead><tr>'+headers.map(h=>'<th>'+safe(h)+'</th>').join('')+'</tr></thead><tbody>'+records.map(row=>'<tr>'+row.map(v=>'<td>'+safe(v??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
let registry={versions:[],active:''};
function registryKey(){return 'model:repository:'+modelProject;}
function applyRegistry(computed,versions){
 registry=versions||{versions:[],active:''};
 const saved=registry.versions.find(v=>v.id===registry.active);
 if(!saved||!computed.model)return computed;
 const fit=computed.model;
 const impacts=fit.features.map((v,i)=>({i,value:saved.weights[i+1]*Math.max(-8,Math.min(8,(v-saved.means[i])/saved.std[i]))})).sort((a,b)=>b.value-a.value);
 const probability=1/(1+Math.exp(-saved.weights[0]-impacts.reduce((sum,x)=>sum+x.value,0)));
 return {...computed,currentFit:fit,model:{...saved,impacts,prob:probability}};
}
function modelsPage(){
 if(!project)return nos('Choose a project with pipeline history.');
 const fit=analysis?.currentFit||analysis?.model;
 const r=analysis.readiness;
 const counts=project.counts;
 const history=box('Imported repository history',recordTable(['Total runs','Successful','Failed'],[[counts.total,counts.successful,counts.failed]]));
 const readiness=box('Training data for '+project.name,recordTable(['Requirement','Available','Still needed'],[
  ['Completed runs with timing',project.rows.length,'—'],
  ['Eligible training examples',r.training,Math.max(0,r.minimum-r.training)],
  ['Successful training examples',r.successful,r.successful?0:1],
  ['Failed training examples',r.failed,r.failed?0:1],
  ['Later evaluation examples',r.evaluation,'—']
 ])+(!fit?'<p>'+safe(shortModel)+'</p>':''));

 return history+readiness+box('Train and evaluate',fit?'<p>Logistic regression fitted to '+fit.train+' historical examples and evaluated on '+fit.test+' later examples.</p>'+action('publishModel','Save and activate model'):'<p>A fitted model will appear when the selected repository meets the training requirements.</p>')+
 box('Version history',registry.versions.length?registry.versions.map(v=>'<div class="row"><strong>'+safe(format(v.at))+'</strong><span>'+safe(pct((v.cm[0]+v.cm[3])/v.test))+' holdout accuracy</span>'+(v.id===registry.active?badge('Active'):action('activateModel','Use version','data-id="'+safe(v.id)+'"'))+'</div>').join(''):nos('No fitted versions saved for this repository.'));
}
let dismissedDormant=new Set();
const dormantKey=w=>JSON.stringify([w.project_id,w.pipeline??w.name]);
function dormantWorkflowGroups(items,empty){
 if(!items.length)return nos(empty);
 const groups=new Map();
 for(const workflow of items){
  const key=workflow.project_id;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(workflow);
 }
 return '<div class="pipeline-groups">'+[...groups.values()].sort((a,b)=>a[0].project.localeCompare(b[0].project)).map(group=>
  '<section class="pipeline-group"><h3>'+safe(group[0].project)+'</h3><ul>'+group.map(w=>
   '<li><label class="inline"><input type="checkbox" name="dormantWorkflow" value="'+safe(dormantKey(w))+'"><strong>'+safe(w.pipeline)+'</strong></label>'+(w.last_run?'<span>Last run '+safe(format(w.last_run))+' <span class="pipeline-age">'+ageDays(w.last_run)+' days inactive</span></span>':'<span>No runs recorded</span>')+'</li>'
  ).join('')+'</ul></section>'
 ).join('')+'</div>';
}
function dormantPage(){
 const visible=workflowSummary.filter(w=>!dismissedDormant.has(dormantKey(w)));
 const dismissed=workflowSummary.filter(w=>dismissedDormant.has(dormantKey(w)));
 const inactive=visible.filter(w=>w.last_run&&ageDays(w.last_run)>=dormantDays).sort((a,b)=>a.last_run.localeCompare(b.last_run)||a.pipeline.localeCompare(b.pipeline));
 const never=visible.filter(w=>!w.last_run).sort((a,b)=>a.pipeline.localeCompare(b.pipeline));
 return box('Inactivity threshold','<form id="dormancy" class="pipeline-filter"><label>Days without a run<input type="number" name="days" min="1" max="3650" required value="'+Number(dormantDays)+'"></label><button class="btn">Save threshold</button></form>')+
 '<div id="dormant-current"><div class="row">'+action('runDormant','Run selected')+action('dismissDormant','Dismiss selected')+'</div>'+
 box('Dormant pipelines ('+inactive.length+')',dormantWorkflowGroups(inactive,'No workflows meet this inactivity threshold.'))+
 box('Never run ('+never.length+')',dormantWorkflowGroups(never,'No workflows without recorded runs.'))+'</div>'+
 '<div id="dormant-dismissed">'+box('Dismissed ('+dismissed.length+')',action('restoreDormant','Restore selected')+
 dormantWorkflowGroups(dismissed,'No dismissed workflows.'))+'</div>'+executionPage(false);
}
let auditSearch='';
function auditRows(){
 const query=auditSearch.trim().toLowerCase();
 const records=auditEntries.map(e=>[format(e.created_at),e.action,e.target,e.result]);
 const matching=records.filter(row=>row.some(value=>String(value??'').toLowerCase().includes(query)));
 return matching.length?recordTable(['Time','Action','Target ID','Result'],matching):nos(query?'No audit records match this search.':'No workflow execution actions recorded.');
}
const accessRoles={owner:'Owner',administrator:'Administrator',devops_engineer:'DevOps Engineer',developer:'Developer',viewer:'Viewer'};
let organizations=[],organizationId='',organizationDetails=null,inviteLink='';
function accessPage(){
 const invitation=location.hash.split('/')[1];
 if(invitation)return box('Organization invitation','<p>Accept this invitation as '+safe(user.email)+'.</p>'+action('acceptTeamInvite','Accept invitation'));
 const current=organizationDetails,managing=current&&['owner','administrator'].includes(current.role);
 const role=current?accessRoles[current.role]:'Owner of your personal workspace';
 const create='<section class="access-panel"><h3>Organization name</h3><form id="create-team" class="access-inline"><input name="name" aria-label="Organization name" maxlength="100" required placeholder="Example: Acme Engineering"><button class="btn pri">Create Organization</button></form>'+
  (organizations.length?'':'<p>No organizations yet. Create one to manage team access.</p>')+'</section>';
 const chooser='<label>Current organization<select id="access-team"'+(organizations.length?'':' disabled')+'>'+(!organizations.length?option('','No org selected',''):'')+organizations.map(o=>option(o.id,o.name,organizationId)).join('')+'</select></label>';
 const choices=Object.entries(accessRoles).filter(([key])=>key!=='owner'&&(current?.role==='owner'||key!=='administrator'));
 const disabled=managing?'':' disabled';
 const invite='<form id="invite-team" class="access-inline"><input type="email" name="email" aria-label="Member email" placeholder="member@company.com" required'+disabled+'><select name="role" aria-label="Invite role"'+disabled+'>'+choices.map(([key,name])=>option(key,name,'developer')).join('')+'</select><button class="btn pri"'+disabled+'>Create Invite Link</button></form>';
 const share=inviteLink?'<label>Invitation link<input readonly id="team-invite-link" value="'+safe(inviteLink)+'"></label>'+action('copyTeamInvite','Copy invite link'):'';
 const members=current?.members.length?'<ul>'+current.members.map(m=>'<li>'+safe(m.email)+' &middot; '+safe(accessRoles[m.role])+'</li>').join('')+'</ul>':'<p>No members yet.</p>';
 const pending=current?.invites.length?'<p>Pending invitations</p><ul>'+current.invites.map(m=>'<li>'+safe(m.email)+' &middot; '+safe(accessRoles[m.role])+'</li>').join('')+'</ul>':'';
 const setup='<section class="card access-section"><h2>Organization Setup</h2><p>Your role controls what actions are enabled. Viewer access is read-only.</p><div class="access-columns"><label>Your role<input readonly value="'+safe(role)+'"></label>'+chooser+create+
  '<section class="access-panel"><h3>Invite member</h3>'+invite+share+members+pending+'</section></div></section>';
 const rows=current?current.audit.map(r=>[format(r.created_at.replace(' ','T')+(r.created_at.includes('T')?'':'Z')),r.email,r.action,r.resource,current.name,'Success',r.action==='Invitation accepted'?'Member joined':r.action==='Invitation created'?'Invite link created':'Organization created']):auditEntries.map(r=>[format(r.created_at),user.email,r.action,r.target,'No org selected',r.result==='accepted'?'Accepted':r.result?.startsWith('HTTP ')?'Failed':r.result||'Pending',r.result==='accepted'?'GitHub accepted the request.':r.result||'Awaiting provider result.']);
 return '<div class="access-page"><p class="access-session">Signed in as '+safe(user.email)+'. Role: '+safe(role)+'.</p>'+setup+
  '<section class="card access-section"><h2>Audit Log</h2><p>Recorded actions show who acted, when, and which resource was affected.</p><div class="audit-results">'+(rows.length?recordTable(['Timestamp','User','Action','Resource','Org','Result','Details'],rows):'<p>No recorded actions yet.</p>')+'</div></section></div>';
}
function auditPage(){
 return box('Execution audit log','<label>Search audit log<input type="search" id="audit-search" value="'+safe(auditSearch)+'"></label><div id="audit-results" class="audit-results" aria-live="polite">'+auditRows()+'</div>');
}
function syncPage(){
 const rows=jobs.map(j=>[j.repo,j.state,j.workflows,j.runs,j.phase,j.last_error]);
 return box('Synchronization history',action('advanceQueue','Process queued imports')+
 '<p>Counts show records already stored for each repository. A completed import can have zero runs if the provider returned no executions.</p>'+
 recordTable(['Repository','State','Workflows','Imported runs','Phase','Provider error'],rows));
}
function workspaceReports(){
 return box('Workspace reports','<form id="workspace-report"><label>Report<select name="kind"><option value="all">Pipeline execution report</option><option value="failures">Failure report</option><option value="inactive">Dormant workflows</option><option value="projects">Project performance</option></select></label><label>Format<select name="format"><option value="html">HTML document</option><option value="csv">CSV</option></select></label><button class="btn">Download report</button></form>');
}
async function exportWorkspaceReport(kind,format){
 let records=workflowSummary;
 if(kind==='all'||kind==='failures'){
  records=[];let page=0;
  while(true){
   const batch=await api('runs?'+new URLSearchParams({page:String(page++),status:kind==='failures'?'failed':''}));
   records.push(...batch.slice(0,50).map(r=>({...r,project:r.projects?.name})));
   if(batch.length<=50)break;
  }
 }
 if(kind==='inactive'){const days=await api('preferences?key=dormant-days')||30;records=records.filter(w=>w.last_run&&ageDays(w.last_run)>=days);}
 let fields=['project','pipeline','runs','failures','successes','avg_seconds','last_run'];
 if(kind==='all'||kind==='failures')fields=['project','pipeline','external_id','started_at','status','duration_s','branch','commit_sha'];
 if(kind==='projects'){
  const groups=new Map(projectsList.map(p=>[p.id,{project:p.name,runs:0,successes:0,failures:0}]));
  for(const w of records){const g=groups.get(w.project_id);if(g)for(const f of ['runs','failures','successes'])g[f]+=w[f];}
  records=[...groups.values()];fields=['project','runs','successes','failures'];
 }
 if(format==='html'){
  const title={all:'Pipeline execution report',failures:'Failure report',inactive:'Dormant workflows',projects:'Project performance'}[kind];
  const headings=fields.map(field=>field.replaceAll('_',' '));
  const table=recordTable(headings,records.map(record=>fields.map(field=>record[field])));
  download(kind+'-report.html','<!doctype html><html lang="en"><meta charset="utf-8"><title>'+safe(title)+'</title><style>body{font:15px system-ui;margin:2rem;color:#172033}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd3df;text-align:left;padding:.5rem}</style><h1>'+safe(title)+'</h1><p>Generated '+safe(date(Date.now()))+' · '+records.length+' records</p>'+table+'</html>','text/html;charset=utf-8');
  return;
 }
 const escape=v=>{let s=String(v??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 download(kind+'-report.csv',[fields,...records.map(w=>fields.map(f=>w[f]))].map(r=>r.map(escape).join(',')).join('\r\n'),'text/csv');
}
function insights(){
 if(route==='predict'&&!projectsList.length)return box('Connect a repository','<p>Import real pipeline runs to evaluate a workflow.</p>'+link('connectors','Open Connectors'));
 if(!project||!analysis)return nos('Choose a repository to view its analysis.');
 if(route==='predict')return prediction();if(route==='optimize')return optimization();
 return box('Project exports',action('csv','Download telemetry CSV')+' '+action('report','Download analysis JSON')+' '+action('storeReport','Save private report'));
}
function render(){
 if(!user){renderSignedOut();return;}
 const routes={'overview-detail':breakdownPage,models:modelsPage,dormant:dormantPage,audit:auditPage,sync:syncPage,dashboard:overviewPage,connectors:connectorsPage,projects:()=>projectPage(false),customize:()=>workflowPage()+executionPage()+projectPage(true),calendar,alerts:notificationsPage,pipelines:runsPage,run:()=>detailPage()+runControls()+logsPage(),predict:insights,optimize:insights,reports:()=>workspaceReports()+insights(),import:importsPage,access:accessPage,account:authPage};
 let content=(user||route==='account')?(routes[route]||overviewPage)():authPage();
 if(['predict','optimize'].includes(route)&&projectsList.length)content=insightPicker()+content;
 if(user&&route==='models')content='<div class="pipeline-filter"><label>Repository '+projectSelect(modelProject)+'</label></div>'+content;
 if(user&&route==='reports')content='<div class="pipeline-filter"><label>Project '+projectSelect(modelProject)+'</label><label>Pipeline<select id=pickPipeline>'+options(pipelineNames,chosenPipeline)+'</select></label></div>'+content;
 const name=route==='overview-detail'?'Overview details':nav[route]?.[0]||'Run details';
 const menuIcon='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
 const navItems=Object.entries(nav).map(([r,[t]],i)=>'<a class="'+(r===route?'on':'')+'" href="#'+r+'"><span class="nav-num" aria-hidden="true">'+String(i+1).padStart(2,'0')+'</span><span>'+t+'</span></a>').join('');
 const chartScroll=document.querySelector('.day-chart')?.scrollLeft;
 root.innerHTML='<div class="app"><header class="worktop"><button data-act=menu class=menu aria-label="Toggle navigation">'+menuIcon+'</button><a class="worktop-brand" href="#dashboard">'+LOGO+'<span>DevOps Intelligence</span></a><form id="globalSearch" class="header-search" role="search"><span class="header-search-icon">'+ic('search',16)+'</span><input type="search" name="query" aria-label="Search pipeline runs" placeholder="Search pipeline runs" value="'+safe(term)+'"></form><span class="sp"></span><details class="account-menu"><summary class="worktop-user" aria-label="Account"><span class="worktop-user-icon">'+ic('user',16)+'</span><span>'+safe(user?.email||'Account')+'</span></summary><div class="account-menu-items"><a class="btn" href="#account">Account settings</a>'+action('logout','Sign out')+'</div></details></header><aside class="side '+(drawer?'open':'')+'">'+navItems+'</aside><main class="page stack"><div class="ph"><div><div class="eyebrow"><span aria-hidden="true">—</span> '+safe(name.toUpperCase())+'</div><h1>'+safe(name)+'</h1></div></div><div role=status id=notice>'+safe(notice)+'</div>'+content+'<footer class="legal-links"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a></footer></main></div>'+chatMarkup();
 const chart=document.querySelector('.day-chart');
 if(chart)chart.scrollLeft=chartScroll??chart.scrollWidth;
}
async function refresh(){
 const requested=location.hash.slice(1);
 if(!user&&requested==='signup')authMode='signup';
 if(!user&&requested!=='account'&&requested!=='signup'){rememberDestination(requested||'connectors');history.replaceState(null,'','#account');}
 if(user&&!requested)history.replaceState(null,'','#connectors');
 if(user&&requested==='continue')history.replaceState(null,'','#'+takeDestination());
 const epoch=++revision;route=location.hash.slice(1).split('/')[0]||'dashboard';if(!Object.hasOwn(nav,route)&&!['run','overview-detail'].includes(route))route='dashboard';
 if(user){
  const pageRoute=route;
  const requests={};
  if(pageRoute==='access'){requests.organizations=api('access/teams');requests.logs=api('audit');}

  const insight=['predict','optimize','reports','models'].includes(pageRoute);
  if(insight||['projects','customize','calendar','pipelines','run'].includes(pageRoute))requests.projects=api('projects');
  if(['connectors','alerts'].includes(pageRoute))requests.connections=api('integrations');
  if(['dormant','reports','models','projects'].includes(pageRoute))requests.summary=api('workflow-summary');
  if(pageRoute==='dormant'){
   requests.days=api('preferences?key=dormant-days');
   requests.dismissedDormant=api('preferences?key=dormant-dismissed');
   requests.workflows=loadWorkflows();
   requests.queue=api('execution-queue');
  }
  if(pageRoute==='audit')requests.logs=api('audit');
  if(['sync','connectors'].includes(pageRoute))requests.jobs=api('jobs');
  if(pageRoute==='overview-detail'){
   chartDetail=null;
   const metric=overviewMetricRoute();
   if(metric?.key==='workflows'){
    requests.metricWorkflows=loadWorkflows();
    requests.projects=api('projects');
   }else if(metric){
    const filters=new URLSearchParams({start:metric.from,end:metric.to,page:String(metric.page)});
    if(metric.status)filters.set('status',metric.status);
    if(metric.timed)filters.set('timed','1');
    requests.metricBreakdown=api('activity/breakdown?'+filters);
   }
  }
  if(pageRoute==='dashboard'){
   requests.daily=api('activity?'+new URLSearchParams({start,end,monitoring:'1'}));
   requests.overviewContext=api('activity/context?'+new URLSearchParams({start,end}));
   requests.overviewRepos=api('activity/repositories?'+new URLSearchParams({start,end,page:String(overviewRepoPage)}));
   requests.projects=api('projects');
   requests.workflows=loadWorkflows();requests.selection=api('preferences?key=selection');
   requests.rows=api('runs?monitoring=1');
  }
  if(pageRoute==='pipelines'){
   const filters=new URLSearchParams({project:projectFilter,day,status,search:term,page:String(page),sort:runSort,...(projectFilter?{}:{monitoring:'1'})});
   requests.rows=api('runs?'+filters);
   requests.runSummary=api('runs/summary?'+filters);
  }
  if(pageRoute==='run')requests.detail=api('runs?id='+encodeURIComponent(requested.split('/')[1]||'missing'));
  if(pageRoute==='customize'){
   requests.workflows=loadWorkflows();requests.queue=api('execution-queue');
   requests.profiles=api('selection-profiles');requests.selection=api('preferences?key=selection');
  }
  if(pageRoute==='import')requests.importSummary=api('import/summary');
  if(pageRoute==='alerts'){requests.notes=api('notifications');requests.channels=api('preferences?key=notifications');requests.inactivity=api('notifications/inactivity');requests.inactivityWorkflows=loadWorkflows();}
  if(pageRoute==='calendar'){
   const window=calendarWindow(calendarDate,calendarView);
   requests.events=api('calendar?'+new URLSearchParams({from:window.first.toISOString(),until:window.end.toISOString()}));
  }
  let data;
  try{data=Object.fromEntries(await Promise.all(Object.entries(requests).map(async ([k,v])=>[k,await v])));}
  catch(error){if(epoch!==revision)return;throw error;}
  if(epoch!==revision)return;
  if(data.organizations){
   organizations=data.organizations;
   if(!organizations.some(o=>o.id===organizationId))organizationId=organizations[0]?.id||'';
   organizationDetails=organizationId?await api('access/team?'+new URLSearchParams({team:organizationId})):null;
   if(epoch!==revision)return;
  }
  if(data.projects)projectsList=data.projects;
  if(data.importSummary)importSummary=data.importSummary;
  if(data.metricWorkflows)chartDetail={known:data.metricWorkflows};
  if(data.metricBreakdown)chartDetail={data:data.metricBreakdown};
  if(data.connections)connections=data.connections;
  if(data.summary)workflowSummary=data.summary;
  if(pageRoute==='projects'){
   projectHistoryCounts=new Map();
   for(const workflow of data.summary){
    const counts=projectHistoryCounts.get(workflow.project_id)||{successful:0,failed:0};
    counts.successful+=Number(workflow.successes);
    counts.failed+=Number(workflow.failures);
    projectHistoryCounts.set(workflow.project_id,counts);
   }
  }

  if(pageRoute==='dormant'){
   dormantDays=data.days||30;
   dismissedDormant=new Set(Array.isArray(data.dismissedDormant)?data.dismissedDormant:[]);
   workflows=data.workflows;
   executionQueue=data.queue;
  }
  if(data.logs)auditEntries=data.logs;
  if(data.jobs){
   jobs=data.jobs;
   if(jobs.some(j=>j.state==='queued'||j.state==='processing'))scheduleImportProgress();
  }
  if(data.daily)daily=data.daily;
  if(data.overviewContext){overviewContext=data.overviewContext;if(overviewContext.pending)scheduleImportProgress();}
  if(data.overviewRepos)overviewRepos=data.overviewRepos;
  if(data.rows)rows=data.rows;
  if(data.runSummary)runSummary=data.runSummary;
  if(data.detail){
   const previousRun=details?.id;
   details=data.detail[0];
   if(previousRun!==details?.id)logData=null;
   const provider=projectsList.find(p=>p.id===details?.project_id)?.provider;
   if(details&&!logData&&['github','gitlab','jenkins'].includes(provider)){
    const runId=details.id;
    try{
     const providerLogs=await api('logs?id='+encodeURIComponent(runId));
     if(epoch!==revision)return;
     logData=providerLogs;
    }catch(error){
     if(epoch!==revision)return;
     notice=error.message;
    }
   }
  }
  if(data.workflows){workflows=data.workflows;executionQueue=data.queue||[];profileNames=data.profiles||[];selection=data.selection?.ids||[];capacity=data.selection?.capacity??50;workflowProject=data.selection?.project||'';}
  if(data.notes){notes=data.notes;channels=data.channels||{};inactivityRules=data.inactivity||[];inactivityWorkflows=data.inactivityWorkflows||[];}
  if(data.events)events=data.events;
  if(insight){
   const repositoryView=['predict','optimize'].includes(pageRoute);
   const choices=repositoryView?matchingProjects():projectsList;
   const completedByProject=new Map();
   for(const workflow of data.summary||[])completedByProject.set(workflow.project_id,(completedByProject.get(workflow.project_id)||0)+workflow.successes+workflow.failures);
   const defaultProject=pageRoute==='models'?[...choices].sort((a,b)=>(completedByProject.get(b.id)||0)-(completedByProject.get(a.id)||0))[0]:choices[0];
   modelProject=choices.some(p=>p.id===modelProject)?modelProject:(repositoryView?'':defaultProject?.id||'');
   project=null;analysis=null;pipelineNames=[];
   if(modelProject){
    const all=await api('analysis?project='+modelProject);
    if(epoch!==revision)return;
    pipelineNames=[...new Set([...all.rows.map(r=>r.pipeline),...(data.summary||[]).filter(w=>w.project_id===modelProject).map(w=>w.pipeline)])].sort((a,b)=>a.localeCompare(b));
    chosenPipeline=pipelineNames.includes(chosenPipeline)?chosenPipeline:pipelineNames[0]||'';
    if(pageRoute==='predict'||pageRoute==='models'){
     const [recent,history,computed,versions]=await Promise.all([
      pageRoute==='predict'?api('runs?'+new URLSearchParams({project:modelProject,status:'failed'})):[],
      api('preferences?key='+encodeURIComponent('repository-predictions:'+modelProject)),
      worker('analyse',all.rows),api('preferences?key='+encodeURIComponent(registryKey()))
     ]);
     if(epoch!==revision)return;
     project={name:projectsList.find(p=>p.id===modelProject).name,rows:all.rows,counts:all.counts,sync:all.sync,recent,history:history||[]};
     analysis=applyRegistry(computed,versions);
     render();
     return;
    }
    const repositoryOptimization=pageRoute==='optimize';
    const key=repositoryOptimization?'':encodeURIComponent(chosenPipeline);
    const historyRows=repositoryOptimization?all.rows:all.rows.filter(r=>r.pipeline===chosenPipeline);
    const [plans,history,computed]=await Promise.all([
     ...['plans:','history:'].map(k=>api('preferences?key='+encodeURIComponent(k+modelProject+':'+key))),
     worker('analyse',historyRows)
    ]);
    if(epoch!==revision)return;
    project={name:repositoryOptimization?projectsList.find(p=>p.id===modelProject).name:chosenPipeline,rows:historyRows,plans:plans||[],history:history||[]};
    analysis=computed;
   }
  }
 }if(epoch===revision)render();
}
async function perform(fn){if(busy)return;busy=true;notice='';try{await fn();}catch(e){notice=e.message;}finally{busy=false;render();}}
let progressTimer;
async function advanceImports(){
 if(!user)return;
 try{
  const result=await api('jobs/progress',{});
  if(route==='connectors'&&!provider&&!guided&&!busy){
   jobs=await api('jobs');
   if(route==='connectors'&&!provider&&!guided&&!busy)render();
  }
  if(route==='dashboard'&&!busy&&!overviewDialog&&!overviewDay&&result.processed&&!result.next)await refresh();
  if(result.next)scheduleImportProgress(Math.max(500,Date.parse(result.next)-Date.now()));
 }catch{scheduleImportProgress(30000);}
}
function scheduleImportProgress(delay=500){
 clearTimeout(progressTimer);
 progressTimer=setTimeout(advanceImports,Math.min(delay,180000));
}
async function listing(){repositories=await api('connect/'+provider+'/repos?page='+repoPage);}
async function updateProject(id,fields){await api('project/update',{id,...fields});await refresh();}
async function reorder(from,to){const list=projectsList.map(p=>p.id);list.splice(list.indexOf(from),1);list.splice(list.indexOf(to),0,from);await api('projects/order',{ids:list});await refresh();}
document.addEventListener('click',event=>{
 const el=event.target.closest('button');if(!el)return;const a=el.dataset.act||el.dataset.action,p=el.dataset.p,id=el.dataset.id;
 if(el.dataset.authMode&&!busy){
  authEmail=document.querySelector('#auth-email')?.value??authEmail;
  authMode=el.dataset.authMode;history.replaceState(null,'',authMode==='signup'?'#signup':'#account');notice='';render();
  (document.querySelector('#auth-email')||document.querySelector('[data-auth-mode="login"]'))?.focus();return;
 }
 if(el.hasAttribute('data-toggle-password')){
  const field=document.querySelector('#auth-password');
  field.type=field.type==='password'?'text':'password';
  el.textContent=field.type==='password'?'Show':'Hide';return;
 }
 if(a==='toggleWorkspaceChat'){workspaceChatOpen=!workspaceChatOpen;updateWorkspaceChat(workspaceChatOpen);return;}
 if(a==='inspectRun'){void inspectRun(id,el);return;}
 if(a==='closeRunInspector'){closeRunInspector();return;}
 if(a==='inspectorJobLog'){void inspectJob(el.dataset.job,el.dataset.jobLabel);return;}
 if(a==='openOverviewMetric'){void openOverviewDialog(id);return;}
 if(a==='closeOverviewMetric'){closeOverviewDialog();return;}
 if(a==='overviewMetricPage'&&overviewDialog){void openOverviewDialog(overviewDialog.key,Number(id));return;}
 if(!a&&!el.dataset.day&&!el.dataset.stage)return;
 perform(async()=>{
  if(el.dataset.day||a==='dayNext'||a==='dayPrevious'){
   if(el.dataset.day){overviewDay=el.dataset.day;overviewDayPage=0;}else overviewDayPage+=a==='dayNext'?1:-1;
   overviewDayRows=await api('runs?'+new URLSearchParams({day:overviewDay,page:String(overviewDayPage),monitoring:'1'}));
   requestAnimationFrame(()=>document.querySelector('#overview-day-details')?.scrollIntoView({block:'nearest'}));return;
  }
  if(a==='showAllImportedRuns'){
   await api('preferences',{key:'selection',value:{ids:[],capacity:50,project:'',applied:false}});
   await refresh();return;
  }
  if(a==='showLatestImportedRuns'&&overviewContext?.latest){
   end=overviewContext.latest;
   start=new Date(Date.parse(end)-29*864e5).toISOString().slice(0,10);
   range=0;overviewDay='';await refresh();return;
  }
  if(a==='overviewRepoNext'||a==='overviewRepoPrev'){
   overviewRepoPage+=a==='overviewRepoNext'?1:-1;await refresh();return;
  }
  if(a==='clearOverviewDay'){overviewDay='';overviewDayRows=[];return;}
  if(a==='clearWorkflowFilters'){workflowSearch='';workflowProject='';workflowPageIndex=0;return;}
  if(a==='bulkSelect'){const count=Number(document.querySelector('#capacity').value);if(!Number.isInteger(count)||count<0||count>3000)throw Error('Enter a number between 0 and 3,000.');capacity=count;selection=matchingWorkflows().slice(0,count).map(w=>w.id);}
  if(a==='wfPrev')workflowPageIndex--;if(a==='wfNext')workflowPageIndex++;
  if(a==='deleteProfile'&&activeProfile&&confirm('Delete '+activeProfile+'?')){await api('selection-profiles',{name:activeProfile});profileNames=profileNames.filter(n=>n!==activeProfile);activeProfile='';}
  if(a==='clearSelection'){selection=[];return;}
  if(a==='saveSelection'||a==='resetSelection'){
   const reset=a==='resetSelection';
   if(reset){selection=[];capacity=50;workflowProject='';workflowSearch='';}
   else{capacity=Number(document.querySelector('#capacity').value);workflowProject=document.querySelector('#workflow-filter select').value;}
   if(!Number.isInteger(capacity)||capacity<0||capacity>3000)throw Error('Choose a limit between 0 and 3,000.');
   await api('preferences',{key:'selection',value:{ids:selection,capacity,project:workflowProject,applied:!reset}});
   page=0;day=term=status=projectFilter=overviewDay='';
   if(reset)await refresh();else location.hash='pipelines';return;
  }
  if(a==='execute'){const op=el.dataset.op,target=el.dataset.target,label=el.dataset.label;if(!confirm('Confirm '+op+' for '+label+'? This sends a real request to GitHub.'))return;await api('execute',{action:op,id:target,confirm:true});notice='GitHub accepted the request.';}
  if(a==='advanceQueue'){const result=await api('jobs/progress',{});jobs=await api('jobs');if(result.next)scheduleImportProgress();notice=result.processed+' sync steps processed.';}
  if(a==='publishModel'||a==='activateModel'){
   const key=registryKey();
   if(a==='publishModel'){
    const fit=analysis.currentFit||analysis.model;
    const version={...fit,at:new Date().toISOString(),id:crypto.randomUUID()};
    registry={versions:[version,...registry.versions],active:version.id};
   }else registry={...registry,active:id};
   await api('preferences',{key,value:registry});await refresh();
  }
  if(a==='guided')guided=p;
  if(a==='telegram')location.assign((await api('telegram/start',{})).url);
  if(a==='testTelegram'){await api('telegram/test',{});notice='Telegram accepted the test message. Check your bot chat.';return;}
  if(a==='unlinkTelegram'){await api('telegram/disconnect',{});await refresh();}
  if(a==='checkInactivity'){await api('notifications/inactivity/check',{});notice='Inactivity checked. Review notification history below.';await refresh();return;}
  if(a==='removeInactivity'){await api('notifications/inactivity',{workflow:id,remove:true});await refresh();return;}
  if(a==='readNote'){await api('notifications/read',{id});await refresh();}
  if(a==='logs'||a==='jobLog'){logData=await api('logs?id='+details.id+(a==='jobLog'?'&job='+encodeURIComponent(el.dataset.job):''));logQuery='';}
  if(a==='copyLog'){await navigator.clipboard.writeText(logData.text);notice='Copied retrieved log.';}
  if(a==='downloadLog')download('run-log.txt',logData.text,'text/plain');
  if(a==='menu')drawer=!drawer;
  if(a==='setup')notice=!capabilities.authReady?'The workspace database must be available before connecting providers.':!user?'Sign in from Account to connect a provider.':'Register the OAuth application and configure its client ID and secret in hosting settings.';
  if(a==='githubLogin'||a==='githubLink')location.assign((await api(a==='githubLink'?'auth/github/link':'auth/github',{})).url);
  if(a==='githubLogin'||a==='githubLink')location.assign((await api(a==='githubLink'?'auth/github/link':'auth/github',{})).url);
  if(a==='googleLink')location.assign((await api('auth/google/link',{})).url);
  if(a==='connect'||a==='google')location.assign((await api(a==='google'?'auth/google':'connect/'+p+'/start',{})).url);
  if(a==='manageGithub'&&confirm('Authorize GitHub repository creation, read, write, and deletion for this workspace?'))location.assign((await api('connect/github/start',{repositoryManagement:true})).url);
  if(a==='switchGithub'&&confirm('Replace the GitHub connection in this workspace? Imported projects and reports will stay here.'))location.assign((await api('connect/github/start',{})).url);
  if(a==='discover'){
   provider=p;repoPage=1;
   if(p==='github'){
    Object.assign(githubRepos,{rows:[],selected:new Map(),next:1,done:false,query:'',page:0,progress:'',selectedOnly:false});
    await fetchGitHubPage();
   }else await listing();
  }
  if(a==='github-repo-clear'){githubRepos.selected.clear();githubRepos.page=0;}
  if(a==='github-repo-view'){githubRepos.selectedOnly=!githubRepos.selectedOnly;githubRepos.page=0;}
  if(a==='github-repo-page-all')for(const repo of matchingGitHubRepos().slice(githubRepos.page*githubPageSize,(githubRepos.page+1)*githubPageSize))githubRepos.selected.set(repo.external_id,repo);
  if(a==='github-repo-prev')githubRepos.page--;
  if(a==='github-repo-next'){
   const next=githubRepos.page+1;
   if(!githubRepos.selectedOnly)await findGitHubMatches(next*githubPageSize+1);
   const total=githubRepos.selectedOnly?githubRepos.selected.size:matchingGitHubRepos().length;
   if(total>next*githubPageSize)githubRepos.page=next;
  }
  if(a==='github-repo-import')await importGitHubSelection();
  if(a==='repo-prev'||a==='repo-next'){repoPage+=a==='repo-prev'?-1:1;await listing();}
  if(a==='disconnect'&&confirm('Disconnect '+p+' and remove its saved credentials?')){const result=await api('connect/'+p+'/disconnect',{});provider='';notice=result.revoked?'Disconnected and revoked provider access.':'Disconnected. Review the remaining grant in your provider account.';await refresh();}
  if(a==='logout'){await api('auth/logout',{});takeDestination();history.replaceState(null,'','#account');location.reload();}
  if(a==='prev'||a==='next'){page+=a==='prev'?-1:1;await refresh();}
  const obj=projectsList.find(x=>x.id===id);
  if(a==='pin')await updateProject(id,{pinned:!obj.pinned});if(a==='monitor')await updateProject(id,{monitored:!obj.monitored});if(a==='review')await updateProject(id,{review:true});
  if(a==='up'){const i=projectsList.indexOf(obj);if(i>0)await reorder(id,projectsList[i-1].id);}
  if(['runDormant','dismissDormant','restoreDormant'].includes(a)){
   const area=document.getElementById(a==='restoreDormant'?'dormant-dismissed':'dormant-current');
   const selected=new Set([...area.querySelectorAll('input[name=dormantWorkflow]:checked')].map(field=>field.value));
   if(!selected.size)throw Error('Select at least one workflow.');
   if(a==='runDormant'){
    const targets=workflows.filter(w=>selected.has(dormantKey(w))&&w.enabled&&w.projects.provider==='github');
    if(targets.length!==selected.size||targets.length>50)throw Error('Choose 1 to 50 enabled GitHub workflows to run.');
    if(!confirm('Queue '+targets.length+' GitHub workflows?\n\n'+targets.map(w=>w.projects.name+' / '+w.name).join('\n')))return;
    await api('execution-queue',{ids:targets.map(w=>w.id),scheduled:new Date().toISOString(),batch:crypto.randomUUID(),concurrency:1,confirm:true});
    notice='Selected workflows queued.';
   }else{
    const next=a==='restoreDormant'?[...dismissedDormant].filter(key=>!selected.has(key)):[...new Set([...dismissedDormant,...selected])];
    await api('preferences',{key:'dormant-dismissed',value:next});
    notice=a==='restoreDormant'?'Selected workflows restored.':'Selected workflows dismissed from this list.';
   }
   await refresh();
   return;
  }
  if(a==='runPrediction'&&route==='predict'&&modelProject){
   await refresh();
   if(route==='predict'&&project&&analysis)notice=analysis.model?'Prediction recalculated from the latest imported runs.':'Run history refreshed. A prediction requires more eligible training data.';
   return;
  }
  if(a==='importDetails'){await openImportDetails(p,Number(el.dataset.page||0));return;}
  if(a==='importRepositoryRuns'){
   const records=await api('runs?'+new URLSearchParams({project:id}));
   showWorkspaceDetail('Imported repository runs','<div class="row">'+action('importDetails','Back to import details','data-p="'+safe(p)+'"')+action('history','Open all pipeline runs','data-id="'+safe(id)+'"')+'</div>'+runTable(records.slice(0,50)));
   return;
  }
  if(a==='projectRunHistory'){await openProjectHistory(id,Number(el.dataset.days||30));return;}
  if(a==='acceptTeamInvite'){
   const result=await api('access/accept',{token:location.hash.split('/')[1]});
   organizationId=result.id;location.hash='access';return;
  }
  if(a==='copyTeamInvite'){await navigator.clipboard.writeText(inviteLink);notice='Invitation link copied.';return;}
  if(a==='history'){detailDialog?.close();projectFilter=id;page=0;day=term=status='';location.hash='pipelines';}
  if(el.dataset.stage||a==='save'){const key=a==='save'&&route==='predict'?'repository-predictions:'+modelProject:(a==='save'?'history:':'plans:')+modelProject+':'+(route==='optimize'?'':encodeURIComponent(chosenPipeline));const value=a==='save'?[...project.history,{at:Date.now(),prob:analysis.model.prob,n:project.rows.length}]:project.plans.includes(el.dataset.stage)?project.plans.filter(s=>s!==el.dataset.stage):[...project.plans,el.dataset.stage];await api('preferences',{key,value});await refresh();}
  if(a==='storeReport'){const saved=await api('reports/save',{project:project.name,analysis,plan:project.plans,history:project.history});const a=document.createElement('a');a.href=saved.url;a.rel='noopener noreferrer';a.target='_blank';a.click();notice='Private report saved to your workspace.';}
  if(a==='csv')download('pipeline-runs.csv',csv(project.rows),'text/csv');if(a==='report')download('pipeline-report.json',JSON.stringify({project:project.name,analysis,plan:project.plans,history:project.history},null,2),'application/json');
 });
});
document.addEventListener('submit',e=>{if(e.target.method==='dialog')return;e.preventDefault();const form=e.target,d=new FormData(form),b=Object.fromEntries(d),submit=e.submitter?.value;
 if(form.id==='workspace-chat-form'){void askWorkspace(String(b.question||'').trim());return;}
 perform(async()=>{if(form.id==='reset-password'){await api('auth/reset',{token:resetToken,password:b.password});resetToken='';notice='Password updated. Sign in with your new password.';return;}if(form.id==='auth'){authEmail=b.email;const intent=submit||authMode;const result=await api('auth/'+intent,b);if(intent==='login'||result.signedIn){user=await api('me');const destination=takeDestination();location.hash=destination;}else notice=intent==='recover'?'If an account exists for this email, check your inbox for a reset link.':'Check your inbox to confirm your email.';}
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
 if(form.id==='inactivity-rule'){await api('notifications/inactivity',{workflow:b.workflow,days:Number(b.days==='custom'?b.customDays:b.days)});notice='Inactivity alert saved.';}
 if(form.id==='telegram-connect'){await api('telegram/connect',{token:b.token,chat:b.chat});form.reset();notice='Telegram bot connected.';}
 if(form.id==='notifications'){await api('preferences',{key:'notifications',value:{failure:d.getAll('failure'),review:d.getAll('review'),dormant:d.getAll('dormant')}});notice='Delivery preferences saved.';}
 if(form.id==='logfilter'){logQuery=b.query;logLevel=b.level;return;}
 if(form.id==='password'){await api('auth/password',b);notice='Password updated.';}
 if(form.id==='github-repo-search'){
  githubRepos.query=b.query.trim();githubRepos.page=0;githubRepos.selectedOnly=false;
  await findGitHubMatches(githubRepos.query?Infinity:githubPageSize);
  return;
 }
 if(form.id==='github-repo-bulk'){
  const count=Number(b.count);
  if(!Number.isInteger(count)||count<1||count>5000)throw Error('Enter a number from 1 to 5,000.');
  githubRepos.count=count;
  await findGitHubMatches(count);
  const matches=matchingGitHubRepos().slice(0,count);
  githubRepos.selected=new Map(matches.map(r=>[r.external_id,r]));
  githubRepos.page=0;githubRepos.selectedOnly=true;
  notice=matches.length<count?'Only '+matches.length+' accessible matching repositories were found.':matches.length+' repositories selected. Review the selection or choose Import selected.';
  return;
 }
 if(form.id==='repos'){const ids=d.getAll('repo');if(!ids.length)throw Error('Select at least one repository.');await api('connect/'+provider+'/sync',{ids,page:repoPage});provider='';scheduleImportProgress();notice='Repositories saved in Main projects. See the synchronization queue below for import status.';}
 if(form.id==='create-team'){const result=await api('access/teams',{name:b.name});organizationId=result.id;inviteLink='';notice='Organization created.';}
 if(form.id==='invite-team'){const result=await api('access/invite',{team:organizationId,email:b.email,role:b.role});inviteLink=result.link;notice='Invitation created. Share the link with the invited member.';}
 if(form.id==='workspace-report'){await exportWorkspaceReport(b.kind,b.format);return;}
 if(form.id==='dormancy'){await api('preferences',{key:'dormant-days',value:Number(b.days)});}
 if(form.id==='dates'){chartDetail=null;overviewDay='';if(b.start>b.end||Date.parse(b.end)-Date.parse(b.start)>365*864e5)throw Error('Select a range of up to one year.');start=b.start;end=b.end;}
 if(form.id==='runFilters'){projectFilter=form.querySelector('select').value;status=b.status;day=b.day;term=b.q;runSort=b.sort;page=0;}
 if(form.id==='event')await api('calendar',{project_id:form.querySelector('select').value,title:b.title,scheduled_at:new Date(b.when).toISOString()});
 if(form.id==='import'){if(b.file.size>12*1024*1024)throw Error('Maximum file size is 12 MB.');const data=await worker('parse',await b.file.text());for(let i=0;i<data.length;i+=2000)await api('import',{name:b.name,rows:data.slice(i,i+2000)});notice=data.length+' runs processed.';}
 await refresh();});});
document.addEventListener('input',e=>{
 if(!['capacity','capacity-slider'].includes(e.target.id))return;
 capacity=Number(e.target.value);
 document.getElementById(e.target.id==='capacity'?'capacity-slider':'capacity').value=capacity;
});
document.addEventListener('input',e=>{
 if(e.target.id==='workflow-query'){
  const start=e.target.selectionStart,end=e.target.selectionEnd;
  workflowSearch=e.target.value;
  workflowPageIndex=0;
  render();
  const field=document.getElementById('workflow-query');
  field.focus({preventScroll:true});
  field.setSelectionRange(start,end);
  return;
 }
 if(e.target.id==='audit-search'){
  auditSearch=e.target.value;
  document.getElementById('audit-results').innerHTML=auditRows();
  return;
 }
 if(e.target.id!=='insight-search')return;
 insightSearch=e.target.value;
 document.getElementById('pickProject').innerHTML=insightOptions();
});
document.addEventListener('dblclick',e=>{
 const button=e.target.closest('.import-platform')?.querySelector('[data-act=importDetails]');
 if(button&&e.target!==button)button.click();
});
document.addEventListener('change',e=>{const t=e.target;
 if(t.id==='access-team'){organizationId=t.value;inviteLink='';perform(refresh);return;}
 if(t.form?.id==='workflow-filter'&&t.name==='project'){
  workflowProject=t.value;
  workflowPageIndex=0;
  render();
  document.querySelector('#workflow-filter select')?.focus({preventScroll:true});
  return;
 }

 if(t.form?.id==='inactivity-rule'&&t.name==='days'){
  const field=t.form.elements.customDays;
  field.disabled=t.value!=='custom';
  field.closest('label').hidden=field.disabled;
  if(!field.disabled)field.focus();
  return;
 }

 if(t.id==='insight-platform'){insightPlatform=t.value;perform(refresh);return;}if(t.id==='profile-choice'){perform(async()=>{if(!t.value){activeProfile='';return;}const saved=await api('preferences?key='+encodeURIComponent('selection-profile:'+t.value));if(!saved)throw Error('Profile no longer exists.');activeProfile=t.value;selection=saved.ids;capacity=saved.capacity;});return;}if(t.hasAttribute('data-repo-all')){for(const field of t.form.querySelectorAll('[name=repo]'))field.checked=t.checked;return;}if(t.name==='github-repo'){
 const repo=githubRepos.rows.find(r=>r.external_id===t.value);
 if(t.checked&&repo)githubRepos.selected.set(repo.external_id,repo);else githubRepos.selected.delete(t.value);
 const scroll=document.querySelector('.github-repo-list')?.scrollTop||0;
 if(githubRepos.selectedOnly)githubRepos.page=Math.min(githubRepos.page,Math.max(0,Math.ceil(githubRepos.selected.size/githubPageSize)-1));
 render();
 const list=document.querySelector('.github-repo-list');
 if(list)list.scrollTop=scroll;
 document.querySelector('[name="github-repo"][value="'+CSS.escape(t.value)+'"]')?.focus({preventScroll:true});
 return;
}if(t.name==='repo'){const fields=[...t.form.querySelectorAll('[name=repo]')],all=t.form.querySelector('[data-repo-all]');all.checked=fields.every(f=>f.checked);all.indeterminate=!all.checked&&fields.some(f=>f.checked);return;}if(t.dataset.wf){selection=t.checked?[...new Set([...selection,t.dataset.wf])]:selection.filter(v=>v!==t.dataset.wf);render();return;}if(!['range','calendar-date','calendar-view','pickPipeline'].includes(t.id)&&!(t.id==='pickProject'&&['predict','reports','optimize','models'].includes(route))&&!t.dataset.priority&&!t.dataset.state)return;perform(async()=>{
 if(t.id==='range'){chartDetail=null;overviewDay='';range=Number(t.value);if(range){end=today();start=new Date(Date.now()-(range-1)*864e5).toISOString().slice(0,10);}await refresh();}
 if(t.id==='pickPipeline'){chosenPipeline=t.value;await refresh();}if(t.id==='calendar-date'||t.id==='calendar-view'){if(t.id==='calendar-view')calendarView=t.value;else calendarDate=t.value||localDateKey(new Date());await refresh();}
 if(t.id==='pickProject'&&['predict','reports','optimize','models'].includes(route)){modelProject=t.value;await refresh();}
 if(t.dataset.priority)await updateProject(t.dataset.priority,{priority:t.value});if(t.dataset.state)await updateProject(t.dataset.state,{status:t.value});
 });});
let dragging='';document.addEventListener('dragstart',e=>{dragging=e.target.closest('[draggable]')?.dataset.id||'';});document.addEventListener('dragover',e=>{if(dragging)e.preventDefault();});document.addEventListener('drop',e=>{const target=e.target.closest('[draggable]')?.dataset.id;if(target&&dragging&&target!==dragging){e.preventDefault();const from=dragging;perform(()=>reorder(from,target));}dragging='';});
addEventListener('hashchange',()=>{if(activeRunInspector)closeRunInspector();overviewDialog=null;workspaceChatOpen=false;drawer=false;notice='';logData=null;refresh().catch(e=>{notice=e.message;render();});});
(async()=>{try{capabilities=await api('status');if(capabilities.authReady){try{user=await api('me');}catch(err){if(err.status!==401)throw err;}if(user)scheduleImportProgress();}await refresh();}catch(e){notice=e.message;route='connectors';render();}})();

