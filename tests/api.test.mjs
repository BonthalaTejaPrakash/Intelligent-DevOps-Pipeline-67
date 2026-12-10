import {openDatabase} from '../server/local-database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const host='https://workspace.example';
const send=(path,options={},env={})=>worker.fetch(new Request(host+path,options),env,{});
async function completeGoogleOAuth(env,identity,{link=false,sessionCookie=''}={}){
 const headers={Origin:host};if(sessionCookie)headers.Cookie=sessionCookie;
 const begin=await send(link?'/api/auth/google/link':'/api/auth/google',{method:'POST',headers},env);
 if(!begin.ok)return begin;
 const {url}=await begin.json(),state=new URL(url).searchParams.get('state'),googleCookie=begin.headers.get('set-cookie').split(';')[0];
 assert.equal(new URL(url).searchParams.get('prompt'),'select_account');
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const target=String(input);
  if(target==='https://oauth2.googleapis.com/token')return new Response(JSON.stringify({access_token:'test-access-token'}),{status:200});
  if(target==='https://openidconnect.googleapis.com/v1/userinfo')return new Response(JSON.stringify(identity),{status:200});
  return originalFetch(input,init);
 };
 try{return await worker.fetch(new Request(host+'/api/auth/callback?'+new URLSearchParams({state,code:'test-code'}),{headers:{Cookie:[sessionCookie,googleCookie].filter(Boolean).join('; ')}}),env,{});}
 finally{globalThis.fetch=originalFetch;}
}
test('unconfigured workspace discloses capability flags only',async()=>{const r=await send('/api/status');const s=await r.json();assert.equal(s.authReady,false);assert.equal(s.connectors.github,false);});
test('unauthenticated project reads denied',async()=>{assert.equal((await send('/api/projects',{}, {DB:openDatabase(':memory:')})).status,401);});
test('cross-site mutation and unauthenticated job tick denied',async()=>{assert.equal((await send('/api/import',{method:'POST',headers:{Origin:'https://other.example'}})).status,403);assert.equal((await send('/api/jobs/tick',{method:'POST'})).status,403);});
test('reject unsigned Telegram webhook',async()=>{assert.equal((await send('/api/telegram/hook',{method:'POST'})).status,403);});
test('missing callback state denied',async()=>{const r=await send('/api/auth/callback',{}, {DB:openDatabase(':memory:')});assert.equal(r.status,400);});
test('Google sign-in requires password authentication before linking an existing email',async()=>{
 const env={DB:openDatabase(':memory:'),GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-secret'},email='one@example.test',password='workspace-password';
 try{
  const signup=await send('/api/auth/signup',{method:'POST',headers:{Origin:host},body:JSON.stringify({email,password})},env);
  assert.equal(signup.status,200);
  const response=await completeGoogleOAuth(env,{sub:'google-user-1',email,email_verified:true});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),'/?auth=google-existing#account');
  const [account]=env.DB.prepare('select id,google_id,password from users where email=?').bind(email).all().results;
  assert.equal(account.google_id,null);
  const login=await send('/api/auth/login',{method:'POST',headers:{Origin:host},body:JSON.stringify({email,password})},env);
  assert.equal(login.status,200);
  const sessionCookie=login.headers.get('set-cookie').match(/__Host-di-session=[^;]+/)?.[0];
  assert.ok(sessionCookie);
  assert.equal((await completeGoogleOAuth(env,{sub:'google-user-1',email,email_verified:true},{link:true})).status,401);
  const linked=await completeGoogleOAuth(env,{sub:'google-user-1',email,email_verified:true},{link:true,sessionCookie});
  assert.equal(linked.status,303);
  assert.equal(linked.headers.get('location'),'/#account');
  const [afterLink]=env.DB.prepare('select google_id,password from users where id=?').bind(account.id).all().results;
  assert.equal(afterLink.google_id,'google-user-1');
  assert.equal(afterLink.password,account.password);
  assert.equal((await (await send('/api/me',{headers:{Cookie:sessionCookie}},env)).json()).googleLinked,true);
  const wrongEmail=await completeGoogleOAuth(env,{sub:'other-google-user',email:'other@example.test',email_verified:true},{link:true,sessionCookie});
  assert.equal(wrongEmail.headers.get('location'),'/?auth=google-link-email#account');
  const alreadyLinked=await completeGoogleOAuth(env,{sub:'different-google-user',email,email_verified:true},{link:true,sessionCookie});
  assert.equal(alreadyLinked.headers.get('location'),'/?auth=google-linked#account');
 }finally{env.DB.close();}
});
test('production assets contain no generated sample runs or device database',async()=>{for(const path of ['/','/workspace.js','/engine.js']){const r=await send(path);assert.equal(r.status,200);assert.doesNotMatch(await r.text(),/function sample\(|indexedDB\.open|Open sample pipeline|localStorage\.setItem/);}});


test('GitHub sign-in checks state and requires explicit linking to an existing named account',async()=>{
 const db=openDatabase(':memory:'),env={DB:db,GITHUB_LOGIN_CLIENT_ID:'test',GITHUB_LOGIN_CLIENT_SECRET:'test'};
 const originalFetch=globalThis.fetch;
 const email='github-user@example.test';
 try{
  const signup=await send('/api/auth/signup',{method:'POST',headers:{Origin:host},body:JSON.stringify({name:'Workspace User',email,password:'workspace-password'})},env);
  const session=signup.headers.get('set-cookie').split(';')[0];
  globalThis.fetch=async input=>{
   const fixtures={'https://github.com/login/oauth/access_token':{access_token:'test-token'},'https://api.github.com/user':{id:42},'https://api.github.com/user/emails':[{email,primary:true,verified:true}]};
   assert.ok(Object.hasOwn(fixtures,String(input)));
   return Response.json(fixtures[String(input)]);
  };
  async function callback(link=false,valid=true){
   const begin=await send('/api/auth/github'+(link?'/link':''),{method:'POST',headers:{Origin:host,Cookie:link?session:''}},env);
   const state=new URL((await begin.json()).url).searchParams.get('state');
   const flow=begin.headers.get('set-cookie').split(';')[0];
   return send('/api/auth/github/callback?'+new URLSearchParams({state:valid?state:'wrong',code:'test-code'}),{headers:{Cookie:link?session+'; '+flow:flow}},env);
  }
  assert.equal((await callback(false,false)).status,400);
  assert.match((await callback()).headers.get('location'),/github-existing/);
  assert.equal((await callback(true)).headers.get('location'),'/#account');
  const signedIn=await callback();
  assert.equal(signedIn.headers.get('location'),'/#continue');
  const me=await send('/api/me',{headers:{Cookie:session}},env);
  assert.deepEqual(await me.json(),{email,name:'Workspace User',githubLinked:true,googleLinked:false});
 }finally{globalThis.fetch=originalFetch;db.close();}
});
