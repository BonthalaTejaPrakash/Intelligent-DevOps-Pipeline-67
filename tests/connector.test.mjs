import {openDatabase} from '../server/local-database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
test('GitHub consent, state binding, verified identity, scoped discovery and queueing (stub upstreams)',async()=>{
 const uid='11111111-1111-4111-8111-111111111111',site='https://workspace.test';
 const env={DB:openDatabase(':memory:'),CONNECTOR_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64'),GITHUB_CLIENT_ID:'test-app',GITHUB_CLIENT_SECRET:'test-secret'};
 const login=await worker.fetch(new Request(site+'/api/auth/signup',{method:'POST',headers:{Origin:site},body:JSON.stringify({email:'owner@example.test',password:'fixture-password'})}),env,{});
 const session=login.headers.get('set-cookie').split(';')[0];
 const actual=global.fetch;let secret,job,grants=0;
 global.fetch=async(input,o={})=>{
 const u=new URL(input),p=u.pathname,b=o.body&&typeof o.body==='string'?JSON.parse(o.body):null;
 let result;
 if(u.host==='github.com'&&p==='/login/oauth/access_token'){grants++;result={access_token:'provider-access'};}
 else if(p==='/user')result={login:'owner'};
 else if(p==='/user/repos'){assert.equal(o.headers.Authorization,'Bearer provider-access');result=u.searchParams.get('page')==='2'&&u.searchParams.get('per_page')==='100'?[{id:43,full_name:'org/second',description:'Second-page project',default_branch:'main'}]:[{id:42,full_name:'org/app',html_url:'https://github.com/org/app'}];}
 else if(p.endsWith('/actions/workflows'))result={workflows:[{id:7,name:'Build',path:'.github/workflows/build.yml',state:'active'}]};
 else if(p.endsWith('/actions/runs'))result={workflow_runs:[{id:8,name:'Build',status:'completed',conclusion:'success',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:01:00Z'}]};
 else throw Error('Unexpected upstream '+p);
 return Response.json(result);
 };
 const request=(p,cookie,body)=>worker.fetch(new Request(site+'/api/connect/github/'+p,{method:body?'POST':'GET',headers:{Origin:site,Cookie:session+'; '+cookie},body:body?JSON.stringify(body):undefined}),env,{});
 try{
 const management=await request('start','',{repositoryManagement:true});
 assert.equal(new URL((await management.json()).url).searchParams.get('scope'),'repo delete_repo');
 const start=await request('start','',{}),url=new URL((await start.json()).url),cookie=start.headers.getSetCookie()[0].split(';')[0];
 assert.equal(url.hostname,'github.com');assert.equal(url.searchParams.get('prompt'),'select_account');assert.ok(url.searchParams.get('code_challenge'));assert.match(start.headers.get('Set-Cookie'),/HttpOnly/);
 assert.equal((await request('callback?code=x&state=incorrect',cookie)).status,400);assert.equal(grants,0);
 assert.equal((await request('callback?code=x&state='+url.searchParams.get('state'),cookie)).status,303);
 secret=env.DB.prepare('select ciphertext from connector_secrets').all().results[0].ciphertext;
 assert.ok(secret&&!secret.includes('provider-access'));
 const repos=await (await request('repos?page=1','')).json();assert.equal(repos[0].name,'org/app');
 assert.equal((await request('sync','',{ids:['other']})).status,400);
 const nextRepos=await (await request('repos?page=2&size=100','')).json();
 assert.deepEqual(nextRepos.map(r=>r.name),['org/second']);
 assert.equal((await request('sync','',{ids:['43','missing'],page:2,size:100,defer:true})).status,409);
 assert.equal(env.DB.prepare('select count(*) as n from sync_jobs').all().results[0].n,0);

 assert.equal((await request('sync','',{ids:['42']})).status,200);job=env.DB.prepare('select * from sync_jobs').all().results[0];assert.equal(job.repo,'org/app');assert.equal(job.phase,'workflows');
 assert.equal((await request('sync','',{ids:['42']})).status,200);
 const progress=await worker.fetch(new Request(site+'/api/jobs/progress',{method:'POST',headers:{Origin:site,Cookie:session}}),env,{});
 assert.deepEqual(await progress.json(),{processed:2,next:null});
 assert.equal(env.DB.prepare('select state from sync_jobs').all().results[0].state,'done');
 assert.equal(env.DB.prepare('select name from pipelines').all().results[0].name,'Build');
 assert.equal(env.DB.prepare('select status from pipeline_runs').all().results[0].status,'success');
 const scoped=(path,body)=>worker.fetch(new Request(site+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:site,Cookie:session},body:body?JSON.stringify(body):undefined}),env,{});
 const [workflow]=env.DB.prepare('select id from pipelines').all().results;
 for(const days of [0,1.5,3651]){
  assert.equal((await scoped('notifications/inactivity',{workflow:workflow.id,days})).status,400);
 }
 const rule=await scoped('notifications/inactivity',{workflow:workflow.id,days:14});
 assert.equal(rule.status,200);
 assert.equal((await rule.json())[0].days,14);
 env.DB.prepare("update pipeline_runs set started_at='2020-01-01T00:00:00Z'").all();
 assert.equal((await scoped('notifications/inactivity/check',{})).status,200);
 assert.equal((await scoped('notifications/inactivity/check',{})).status,200);
 assert.equal(env.DB.prepare("select count(*) n from notification_events where kind='dormant'").all().results[0].n,1);
 const answer=await (await scoped('assistant',{question:'Show runs for org/app'})).json();
 assert.match(answer.answer,/1 imported runs/);
 env.DB.prepare("update pipeline_runs set started_at='2026-01-01T00:00:00Z'").all();
 const [importDetails]=await (await scoped('import/details?provider=github')).json();
 assert.equal(importDetails.name,'org/app');assert.equal(importDetails.state,'done');assert.equal(importDetails.runs,1);
 const projectDaily=await (await scoped('activity?start=2026-01-01&end=2026-01-01&project='+job.project_id)).json();
 assert.equal(projectDaily[0].successful,1);
 assert.deepEqual(await (await scoped('activity?start=2026-01-01&end=2026-01-01&project=unknown')).json(),[]);
 const importSummary=await (await scoped('import/summary')).json();
 assert.deepEqual(importSummary,[{provider:'github',saved:1,with_runs:1,without_runs:0,imported:1,pending:0,failed:0}]);
 const imported=await (await scoped('jobs')).json();
 assert.equal(imported[0].state,'done');assert.equal(imported[0].runs,1);assert.equal(imported[0].workflows,1);
 const context=await (await scoped('activity/context?start=2026-02-01&end=2026-02-28')).json();
 assert.equal(context.imported,1);assert.equal(context.in_range,0);assert.equal(context.latest,'2026-01-01');
 const repositoryActivity=await (await scoped('activity/repositories?start=2026-01-01&end=2026-01-01')).json();
 assert.equal(repositoryActivity[0].name,'org/app');assert.equal(repositoryActivity[0].import_state,'done');
 assert.equal(repositoryActivity[0].imported,1);assert.equal(repositoryActivity[0].in_range,1);assert.equal(repositoryActivity[0].successful,1);

 for(const limit of [0,1]){
  assert.equal((await scoped('preferences',{key:'selection',value:{applied:true,ids:[],capacity:limit,project:job.project_id}})).status,200);
  assert.equal((await (await scoped('runs?monitoring=1')).json()).length,limit);
  const daily=await (await scoped('activity?start=2026-01-01&end=2026-01-01&monitoring=1')).json();
  const breakdown=await (await scoped('activity/breakdown?start=2026-01-01&end=2026-01-01')).json();
  assert.equal(breakdown.projects.length,limit);
  assert.equal(breakdown.total,limit);
  assert.equal(breakdown.counts.successful,limit);
  assert.equal(breakdown.percentiles.total_duration,limit?60:null);
  assert.equal(breakdown.runs.length,limit);
  if(limit)assert.equal(breakdown.runs[0].provider,'github');
  assert.equal(breakdown.percentiles.p95,limit?60:null);
  assert.equal(daily.reduce((n,d)=>n+d.total,0),limit);
  assert.equal((await (await scoped('runs')).json()).length,1);
 }
 }finally{global.fetch=actual;env.DB.close();}
});

