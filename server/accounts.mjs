async function digest(value){return b64(await crypto.subtle.digest('SHA-256',enc.encode(value)));}
async function passwordHash(password,salt=random()){
 if(typeof password!=='string'||password.length<8||password.length>256)fail(400,'Choose a password between 8 and 256 characters.');
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 return salt+'.'+b64(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:100000},key,256));
}
async function accountAction({e,path,method,body,c,set,json,redirect,url,request}){
 const q=(s,v)=>rowsOf(e,s,v),email=String(body.email||'').trim().toLowerCase();
 async function limit(key,max){
  const now=Date.now(),until=now+900000;
  const [row]=await q('insert into login_limits values(?,?,1) on conflict(key) do update set attempts=case when until<? then 1 else attempts+1 end,until=case when until<? then excluded.until else until end returning attempts',[await digest(key),until,now,now]);
  if(row.attempts>max)fail(429,'Too many attempts. Try again in 15 minutes.');
 }
 async function start(id){
  const token=random();
  await q('insert into sessions values(?,?,?)',[await digest(token),id,Date.now()+30*86400000]);set('session',token,30*86400);
 }
 async function create({address=email,password=null,googleId=null,githubId=null,name=null}){
  const id=crypto.randomUUID();
  await e.DB.batch([stmt(e,'insert into users(id,email,password,google_id,github_id,display_name) values(?,?,?,?,?,?)',[id,address,password,googleId,githubId,name]),stmt(e,'insert into organizations(id) values(?)',[id]),stmt(e,'insert into organization_members values(?,?,?)',[id,id,'owner'])]);return id;
 }
 if(path==='auth/logout'&&method==='POST'){
  if(c('session'))await q('delete from sessions where digest=?',[await digest(c('session'))]);set('session','',0);return json({ok:true});
 }
 if(['auth/login','auth/signup','auth/recover'].includes(path)&&method==='POST'){
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)fail(400,'Enter a valid email address.');
  await limit(path+':'+email,12);
  await limit('source:'+path+':'+(request.headers.get('CF-Connecting-IP')||'local'),100);
  const [account]=await q('select * from users where email=?',[email]);
  if(path==='auth/signup'){
   if(account)fail(409,'This email is already registered.');
   const name=typeof body.name==='string'?body.name.trim():null;
   if(body.name!==undefined&&(!name||name.length>100))fail(400,'Enter a name up to 100 characters.');
   const id=await create({password:await passwordHash(body.password),name});await start(id);return json({signedIn:true});
  }
  if(path==='auth/login'){
   const value=await passwordHash(body.password,account?.password?.split('.')[0]||random());
   if(!account?.password||value!==account.password)fail(401,'Incorrect email or password.');
   await start(account.id);return json({ok:true});
  }
  if(!e.RESET_EMAIL_API_KEY||!e.RESET_EMAIL_FROM)fail(503,'The administrator must configure password recovery email.');
  if(account?.password){
   const token=random();await q('insert into resets values(?,?,?)',[await digest(token),account.id,Date.now()+900000]);
   const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+e.RESET_EMAIL_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:e.RESET_EMAIL_FROM,to:email,subject:'Reset your DevOps Intelligence password',text:'Open this link within 15 minutes to set a new password: '+url.origin+'/#reset/'+token})});
   if(!sent.ok)fail(503,'Recovery email delivery is unavailable.');
  }
  return json({ok:true});
 }
 if(path==='auth/reset'&&method==='POST'){
  const token=await digest(String(body.token)),hash=await passwordHash(body.password);
  const lookup='select user_id from resets where digest=? and expires>?';
  const args=[token,Date.now()];
  const result=await e.DB.batch([stmt(e,'update users set password=? where id=('+lookup+') returning id',[hash,...args]),stmt(e,'delete from sessions where user_id=('+lookup+')',args),stmt(e,'delete from resets where user_id=('+lookup+')',args)]);
  if(!result[0].results.length)fail(400,'Reset link expired. Request another link.');return json({ok:true});
 }
 const githubCallback=url.origin+'/api/auth/github/callback';
 const githubConfig=['GITHUB_LOGIN_CLIENT_ID','GITHUB_LOGIN_CLIENT_SECRET'];
 const currentAccount=async()=>c('session')?(await q('select u.id,u.email from sessions s join users u on u.id=s.user_id where s.digest=? and s.expires>?',[await digest(c('session')),Date.now()]))[0]:null;
 if(['auth/github','auth/github/link'].includes(path)&&method==='POST'){
  requireConfig(e,githubConfig);
  const linking=path.endsWith('/link'),current=linking?await currentAccount():null;
  if(linking&&!current)fail(401,'Sign in before connecting GitHub.');
  const state=random(),verifier=random();
  set('github-login',[state,verifier,current?.id||''].join('.'),600);
  return json({url:'https://github.com/login/oauth/authorize?'+new URLSearchParams({
   client_id:e.GITHUB_LOGIN_CLIENT_ID,redirect_uri:githubCallback,scope:'user:email',state,
   code_challenge:await digest(verifier),code_challenge_method:'S256'
  })});
 }
 if(path==='auth/github/callback'&&method==='GET'){
  requireConfig(e,githubConfig);
  const [state,verifier,linkId]=(c('github-login')||'').split('.');
  const code=url.searchParams.get('code');
  if(!verifier||state!==url.searchParams.get('state'))fail(400,'GitHub authorization expired.');
  set('github-login','',0);
  if(!code)return redirect('/?auth=github-cancelled#account');
  const exchange=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams({
   client_id:e.GITHUB_LOGIN_CLIENT_ID,client_secret:e.GITHUB_LOGIN_CLIENT_SECRET,redirect_uri:githubCallback,code,code_verifier:verifier
  })});
  const token=exchange.ok?(await exchange.json()).access_token:null;
  if(!token)fail(401,'GitHub authorization failed.');
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'DevOps-Intelligence'};
  const identity=await fetch('https://api.github.com/user',{headers});
  const profile=identity.ok?await identity.json():{};
  if(!Number.isSafeInteger(profile.id)||profile.id<=0)fail(401,'GitHub identity could not be verified.');
  const githubId=String(profile.id),[linked]=await q('select id from users where github_id=?',[githubId]);
  if(linked&&!linkId){await start(linked.id);return redirect('/#continue');}
  const response=await fetch('https://api.github.com/user/emails',{headers});
  const addresses=response.ok?await response.json():[];
  const address=Array.isArray(addresses)?addresses.find(entry=>entry.primary&&entry.verified===true)?.email?.trim().toLowerCase():null;
  if(!address||address.length>254||!/^\S+@\S+\.\S+$/.test(address))return redirect('/?auth=github-email#account');
  if(linkId){
   const current=await currentAccount();
   if(current?.id!==linkId)fail(401,'Sign in again before connecting GitHub.');
   if(address!==current.email)return redirect('/?auth=github-email#account');
   if(linked&&linked.id!==current.id)return redirect('/?auth=github-linked#account');
   if(!linked){
    const [updated]=await q('update users set github_id=? where id=? and github_id is null returning id',[githubId,current.id]);
    if(!updated)return redirect('/?auth=github-linked#account');
   }
   return redirect('/#account');
  }
  const [existing]=await q('select id from users where email=?',[address]);
  if(existing)return redirect('/?auth=github-existing#account');
  const name=String(profile.name||profile.login||'').trim().slice(0,100)||null;
  await start(await create({address,githubId,name}));return redirect('/#continue');
 }
 if(path==='auth/google'&&method==='POST'){
  requireConfig(e,['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET']);
  const state=random(),verifier=random();set('google',state+'.'+verifier,600);
  return json({url:'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,redirect_uri:url.origin+'/api/auth/callback',response_type:'code',scope:'openid email',prompt:'select_account',state,code_challenge:await digest(verifier),code_challenge_method:'S256'})});
 }
 if(path==='auth/google/link'&&method==='POST'){
  requireConfig(e,['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET']);
  const [current]=c('session')?await q('select u.id from sessions s join users u on u.id=s.user_id where s.digest=? and s.expires>?',[await digest(c('session')),Date.now()]):[];
  if(!current)fail(401,'Sign in before connecting Google.');
  const state=random(),verifier=random();set('google',state+'.'+verifier+'.link',600);
  return json({url:'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,redirect_uri:url.origin+'/api/auth/callback',response_type:'code',scope:'openid email',prompt:'select_account',state,code_challenge:await digest(verifier),code_challenge_method:'S256'})});
 }
 if(path==='auth/callback'){
  const [state,verifier,flow]=(c('google')||'').split('.');
  if(!verifier||state!==url.searchParams.get('state')||!url.searchParams.get('code'))fail(400,'Google authorization expired.');
  set('google','',0);
  const res=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,redirect_uri:url.origin+'/api/auth/callback',grant_type:'authorization_code',code:url.searchParams.get('code'),code_verifier:verifier})});
  if(!res.ok)fail(401,'Google authorization failed.');
  const token=await res.json(),info=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+token.access_token}});
  const data=await info.json();if(!info.ok||!data.email_verified||!data.sub||!data.email)fail(401,'Google email verification failed.');
  const [old]=await q('select id from users where google_id=?',[data.sub]);
  if(flow==='link'){
   const [current]=c('session')?await q('select u.id,u.email from sessions s join users u on u.id=s.user_id where s.digest=? and s.expires>?',[await digest(c('session')),Date.now()]):[];
   if(!current)fail(401,'Sign in before connecting Google.');
   if(data.email.trim().toLowerCase()!==current.email.toLowerCase())return redirect('/?auth=google-link-email#account');
   if(old&&old.id!==current.id)return redirect('/?auth=google-linked#account');
   if(!old){
    const [linked]=await q('update users set google_id=? where id=? and google_id is null returning id',[data.sub,current.id]);
    if(!linked){
     const [same]=await q('select id from users where id=? and google_id=?',[current.id,data.sub]);
     if(!same)return redirect('/?auth=google-linked#account');
    }
   }
   return redirect('/#account');
  }
  let id=old?.id;
  if(!id){
   const email=data.email.trim().toLowerCase(),[existing]=await q('select id,google_id from users where email=?',[email]);
   if(existing)return redirect('/?auth=google-existing#account');
   id=await create({address:email,googleId:data.sub});
  }
  await start(id);return redirect('/#continue');
 }
}
