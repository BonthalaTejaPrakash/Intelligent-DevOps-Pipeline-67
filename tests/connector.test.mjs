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
 else if(p==='/user/repos'){assert.equal(o.headers.Authorization,'Bearer provider-access');result=[{id:42,full_name:'org/app',html_url:'https://github.com/org/app'}];}
 else throw Error('Unexpected upstream '+p);
 return Response.json(result);
 };
 const request=(p,cookie,body)=>worker.fetch(new Request(site+'/api/connect/github/'+p,{method:body?'POST':'GET',headers:{Origin:site,Cookie:session+'; '+cookie},body:body?JSON.stringify(body):undefined}),env,{});
 try{
 const start=await request('start','',{}),url=new URL((await start.json()).url),cookie=start.headers.getSetCookie()[0].split(';')[0];
 assert.equal(url.hostname,'github.com');assert.ok(url.searchParams.get('code_challenge'));assert.match(start.headers.get('Set-Cookie'),/HttpOnly/);
 assert.equal((await request('callback?code=x&state=incorrect',cookie)).status,400);assert.equal(grants,0);
 assert.equal((await request('callback?code=x&state='+url.searchParams.get('state'),cookie)).status,303);
 secret=env.DB.prepare('select ciphertext from connector_secrets').all().results[0].ciphertext;
 assert.ok(secret&&!secret.includes('provider-access'));
 const repos=await (await request('repos?page=1','')).json();assert.equal(repos[0].name,'org/app');
 assert.equal((await request('sync','',{ids:['other']})).status,400);
 assert.equal((await request('sync','',{ids:['42']})).status,200);job=env.DB.prepare('select * from sync_jobs').all().results[0];assert.equal(job.repo,'org/app');assert.equal(job.phase,'workflows');
 }finally{global.fetch=actual;env.DB.close();}
});

