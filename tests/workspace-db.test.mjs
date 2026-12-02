import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/local-database.mjs';
import app from '../dist/server/index.js';
test('accounts, private reports and pipeline data persist across restarts and are tenant isolated',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'workspace-')),file=join(dir,'test.sqlite'),env={DB:openDatabase(file)};
 const origin='https://workspace.test';
 const send=(path,cookie='',body)=>app.fetch(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:cookie},body:body?JSON.stringify(body):undefined}),env,{});
 async function ok(path,cookie,body){const res=await send(path,cookie,body);assert.equal(res.status,200,await res.clone().text());return res;}
 try{
  const password='workspace-password',email='one@example.test';
  const session=async(path,email)=>(await ok(path,'',{email,password})).headers.get('set-cookie').split(';')[0];
  const a=await session('auth/signup',email),b=await session('auth/signup','two@example.test');
  assert.equal((await send('projects')).status,401);
  assert.equal((await send('auth/login','',{email,password:'wrong-password'})).status,401);
  await ok('import',a,{name:'Build',rows:[{id:'1',time:Date.now(),status:1,duration:12,seconds:[1,2,3,6]}]});
  const [project]=await (await ok('projects',a)).json();assert.equal(project.name,'Build');
  assert.deepEqual(await (await ok('projects',b)).json(),[]);
  assert.equal((await (await ok('runs',a)).json())[0].projects.name,'Build');
  await ok('preferences',a,{key:'selection-profile:test',value:{ids:[],capacity:50}});
  assert.deepEqual(await (await ok('selection-profiles',a)).json(),['test']);
  await ok('calendar',a,{project_id:project.id,title:'Review',scheduled_at:new Date().toISOString()});
  assert.equal((await (await ok('calendar',a)).json()).length,1);
  assert.deepEqual(await (await ok('calendar',b)).json(),[]);
  assert.equal((await (await ok('notifications',a)).json()).length,1);
  const {url}=await (await ok('reports/save',a,{project:'Build',analysis:{}})).json(),report=url.split('/api/')[1];
  assert.equal((await send(report,b)).status,404);await ok(report,a);
  env.DB.close();env.DB=openDatabase(file);assert.equal((await (await ok('projects',a)).json())[0].id,project.id);
  await ok('auth/logout',a,{});assert.equal((await send('me',a)).status,401);await session('auth/login',email);
 }finally{env.DB.close();rmSync(dir,{recursive:true,force:true});}
});
