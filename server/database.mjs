const dbTime="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const jsonColumns=new Set(['stages','value','projects','pipelines','execution_batches']);
const stmt=(e,sql,values=[])=>e.DB.prepare(sql).bind(...values);
async function rowsOf(e,sql,values=[]){return (await stmt(e,sql,values).all()).results;}
function ident(name){if(!/^[a-z_]+$/.test(name))throw Error('Invalid database field');return '"'+name+'"';}
// Saved project and limit control the displayed workflow set. Checked IDs are monitoring selections.
function monitoringFilter(org){
 const sql=`(not exists(select 1 from workspace_preferences where organization_id=? and user_id=? and key='selection' and json_extract(value,'$.applied')=1)
 or (pipeline_runs.project_id,pipeline_runs.pipeline) in (
 select w.project_id,w.name from pipelines w join workspace_preferences pref on pref.organization_id=w.organization_id
 where w.organization_id=? and pref.user_id=? and pref.key='selection'
 and (coalesce(json_extract(pref.value,'$.project'),'')='' or w.project_id=json_extract(pref.value,'$.project'))
 order by w.name collate nocase,w.id limit (select max(0,min(3000,cast(json_extract(value,'$.capacity') as integer))) from workspace_preferences where organization_id=? and user_id=? and key='selection')
 ))`;
 return {sql,values:Array(6).fill(org)};
}
const dbTables=new Set('projects pipeline_runs workspace_preferences calendar_events integrations connector_secrets sync_jobs notification_events notification_deliveries telegram_links pipelines audit_logs execution_requests'.split(' '));
async function rest(e,path,{method='GET',body,userId}={}){
 const [table,query]=path.split('?'),params=new URLSearchParams(query);
 if(table.startsWith('rpc/'))return procedure(e,table.slice(4),body||{},userId);
 if(!dbTables.has(table))throw Error('Unknown database table');
 const name=ident(table),conditions=[],bindings=[];
 const columns=params.get('select')||'*';
 const relations={projects:'project_id',pipelines:'workflow_id',execution_batches:'batch_id'};
 const joins=[];
 const selection=columns.match(/[\w!]+\([^)]*\)|\*|\w+/g).map(part=>{
  if(part==='*')return name+'.*';
  if(!part.includes('('))return name+'.'+ident(part);
  const [rel,list]=part.replace('!inner','').slice(0,-1).split('(');
  if(!Object.hasOwn(relations,rel))throw Error('Invalid relation');
  joins.push(' join '+ident(rel)+' on '+ident(rel)+'.id='+name+'.'+ident(relations[rel]));
  return 'json_object('+list.split(',').map(k=>{const col=ident(k);return "'"+k+"',"+ident(rel)+'.'+col;}).join(',')+') as '+ident(rel);
 }).join(',');
 for(const [key,v] of params){
  if(key==='monitoring'&&table==='pipeline_runs'&&userId){const filter=monitoringFilter(userId);conditions.push(filter.sql);bindings.push(...filter.values);continue;}
  if(['select','on_conflict','order','offset','limit'].includes(key))continue;
  const field=key==='execution_batches.organization_id'?'execution_batches.organization_id':name+'.'+ident(key);
  const sep=v.indexOf('.'),op=v.slice(0,sep),value=v.slice(sep+1);
  if(v==='not.is.null'){conditions.push(field+' is not null');continue;}
  if(op==='in'){const items=value.slice(1,-1).split(',');conditions.push(field+' in ('+items.map(()=>'?').join(',')+')');bindings.push(...items);continue;}
  const sqlOp={eq:'=',gt:'>',gte:'>=',lt:'<',like:'like',ilike:'like'}[op];
  if(!sqlOp)throw Error('Unknown filter');
  conditions.push(field+' '+sqlOp+' ?');bindings.push(sqlOp==='like'?value.replaceAll('*','%'):value);
 }
 if(userId){conditions.push((table==='execution_requests'?'execution_batches':name)+'.organization_id=?');bindings.push(userId);}
 const where=conditions.length?' where '+conditions.join(' and '):'';
 const serialize=(key,value)=>value==null?null:jsonColumns.has(key)?JSON.stringify(value):typeof value==='boolean'?Number(value):value;
 let rows;
 if(method==='GET'){
  const order=params.get('order')?.split(',').map(term=>{const [field,dir]=term.split('.');return name+'.'+ident(field)+(dir==='desc'?' desc':' asc');}).join(',');
  rows=await rowsOf(e,'select '+selection+' from '+name+joins.join('')+where+(order?' order by '+order:'')+' limit ? offset ?',[...bindings,Number(params.get('limit')||1000),Number(params.get('offset')||0)]);
 }else if(method==='POST'){
  const records=Array.isArray(body)?body:[body];
  const inserts=records.map(record=>{
   if(userId&&(table!=='workspace_preferences'||record.user_id!==userId||record.organization_id!==userId))fail(403,'Workspace mismatch.');
   const keys=Object.keys(record),conflict=params.get('on_conflict')?.split(',');
   const update=conflict?keys.filter(k=>!conflict.includes(k)).map(k=>ident(k)+'=excluded.'+ident(k)).join(','):'';
   return stmt(e,'insert into '+name+' ('+keys.map(ident)+') values ('+keys.map(()=>'?')+')'+(conflict?' on conflict('+conflict.map(ident)+') do update set '+update:'')+' returning *',keys.map(k=>serialize(k,record[k])));
  });
  rows=[];for(let i=0;i<inserts.length;i+=100){const part=await e.DB.batch(inserts.slice(i,i+100));rows.push(...part.flatMap(r=>r.results));}
 }else if(method==='PATCH'){
  const keys=Object.keys(body);rows=await rowsOf(e,'update '+name+' set '+keys.map(k=>ident(k)+'=?').join(',')+where+' returning *',[...keys.map(k=>serialize(k,body[k])),...bindings]);
 }else if(method==='DELETE'){rows=await rowsOf(e,'delete from '+name+where+' returning *',bindings);}
 else fail(405,'Unsupported database operation.');
 return rows.map(row=>{for(const key of Object.keys(row))if(jsonColumns.has(key)&&typeof row[key]==='string')row[key]=JSON.parse(row[key]);return row;});
}
async function procedure(e,op,b,user){
 const query=(s,v)=>rowsOf(e,s,v);
 if(op==='daily_activity'){const filter=b.monitoring?monitoringFilter(user):{sql:'1',values:[]};return query("select date(started_at) day,count(*) total,sum(status='success') successful,sum(status='failed') failed,sum(status='running') running,sum(status='cancelled') cancelled,count(duration_s) timed,sum(duration_s) seconds from pipeline_runs where organization_id=? and date(started_at) between ? and ? and "+filter.sql+(b.project?" and project_id=?":"")+" group by day order by day",[user,b.start_day,b.end_day,...filter.values,...(b.project?[b.project]:[])]);}
 if(op==='order_projects')return query("update projects set position=(select key from json_each(?) where value=projects.id) where organization_id=? and id in(select value from json_each(?))",[JSON.stringify(b.ids),user,JSON.stringify(b.ids)]);
 if(op==='store_connection')return e.DB.batch([stmt(e,'insert into integrations(organization_id,provider,account) values(?,?,?) on conflict(organization_id,provider) do update set account=excluded.account,last_sync_at=null,verified_at='+dbTime,[b.org_id,b.kind,b.account_name]),stmt(e,'insert into connector_secrets values(?,?,?) on conflict(organization_id,provider) do update set ciphertext=excluded.ciphertext',[b.org_id,b.kind,b.secret_value])]);
 if(op==='claim_sync'||op==='claim_delivery'){
  const table=op==='claim_sync'?'sync_jobs':'notification_deliveries';
  const scoped=Boolean(b.org_id);
  const scope=op==='claim_sync'?'organization_id=?':'event_id in (select id from notification_events where organization_id=?)';
  return query('update '+table+" set state='processing',tries=tries+1,lease=?,available_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','+3 minutes') where id=(select id from "+table+" where state in ('queued','processing') and available_at<="+dbTime+(scoped?" and "+scope:"")+" order by available_at limit 1) returning *",scoped?[crypto.randomUUID(),b.org_id]:[crypto.randomUUID()]);
 }
 if(op==='tick_inactivity'){
  const scope=b.org_id?' and pref.organization_id=?':'';
  return query(`with tracked as (
   select pref.organization_id,w.id,w.name,p.name project,cast(json_extract(rule.value,'$.days') as integer) days,
    max(r.started_at) last_run
   from workspace_preferences pref join json_each(pref.value) rule
   join pipelines w on w.id=json_extract(rule.value,'$.id') and w.organization_id=pref.organization_id
   join projects p on p.id=w.project_id and p.organization_id=w.organization_id
   join pipeline_runs r on r.organization_id=w.organization_id and r.project_id=w.project_id and r.pipeline=w.name
   where pref.key='inactivity-rules' and pref.user_id=pref.organization_id`+scope+` group by pref.organization_id,w.id,days
  )
  insert or ignore into notification_events(organization_id,event_key,kind,title,detail)
  select organization_id,'dormant:'||id||':'||days||':'||last_run,'dormant','Inactive workflow: '||name,
   project||' has no recorded runs for at least '||days||' days. Last run: '||date(last_run)||' UTC.'
  from tracked where days between 1 and 3650 and julianday(last_run)<=julianday('now','-'||days||' days')`,b.org_id?[b.org_id]:[]);
 }
 if(op==='tick_reminders')return query("insert or ignore into notification_events(organization_id,event_key,kind,title,detail) select e.organization_id,'review:'||e.id||':'||e.scheduled_at,'review',e.title,p.name from calendar_events e join projects p on p.id=e.project_id where e.completed_at is null and e.scheduled_at<="+dbTime+" and (p.reviewed_at is null or p.reviewed_at<e.created_at)");
 const schedule="insert or ignore into sync_jobs(organization_id,provider,project_id,repo,phase) select p.organization_id,p.provider,p.id,p.name,case when p.provider='github' then 'workflows' else 'runs' end from projects p join integrations i using(organization_id,provider) where p.monitored and p.status='Active' ";
 if(op==='schedule_sync')return query(schedule+"and p.provider in ('github','azure','jenkins','gitlab','bitbucket') and not exists(select 1 from sync_jobs j where j.project_id=p.id and julianday(j.available_at)>julianday('now','-6 hours')) limit 100");
 if(op==='queue_repository')return e.DB.batch([stmt(e,schedule+"and p.provider='github' and p.external_id=? and not exists(select 1 from webhook_receipts where id=?)",[b.repo_id,b.delivery]),stmt(e,'insert or ignore into webhook_receipts(id) values(?)',[b.delivery])]);
 if(op==='enqueue_execution'){
  const eligible="select w.id from pipelines w join projects p on p.id=w.project_id where w.id in (select value from json_each(?)) and p.organization_id=? and p.status='Active' and p.provider='github' and w.enabled";
  const ids=JSON.stringify(b.targets),time=Date.parse(b.scheduled);
  if(!Number.isFinite(time)||!Number.isInteger(b.parallelism)||b.parallelism<1||b.parallelism>4)fail(400,'Invalid execution schedule.');
  const result=await e.DB.batch([stmt(e,'insert into execution_batches(id,organization_id,scheduled_at,concurrency) select ?,?,?,? where (select count(*) from ('+eligible+'))=? on conflict(id) do nothing returning id',[b.batch,b.org,new Date(time).toISOString(),b.parallelism,ids,b.org,b.targets.length]),stmt(e,'insert into execution_requests(batch_id,workflow_id) select ?,value from json_each(?) where changes()>0',[b.batch,ids])]);
  if(!result[0].results.length&&!(await query('select id from execution_batches where id=? and organization_id=?',[b.batch,b.org])).length)fail(409,'Ineligible workflows or conflicting batch.');
  return;
 }
 if(op==='claim_execution'){
  const result=await e.DB.batch([stmt(e,"update execution_requests set state='uncertain' where state='dispatching' and julianday(updated_at)<julianday('now','-5 minutes')"),stmt(e,"update execution_requests set state='dispatching',updated_at="+dbTime+" where id=(select r.id from execution_requests r join execution_batches b on b.id=r.batch_id where r.state='queued' and b.scheduled_at<="+dbTime+" and (select count(*) from execution_requests x where x.batch_id=b.id and x.state='dispatching')<b.concurrency order by b.queued_at,r.id limit 1) returning *")]);return result[1].results;
 }
 throw Error('Unknown database operation');
}
