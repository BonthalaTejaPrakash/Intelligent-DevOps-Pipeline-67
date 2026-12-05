const encode=encodeURIComponent;
export const providers={
 gmail:{auth:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',scope:'openid email https://www.googleapis.com/auth/gmail.send',api:'https://openidconnect.googleapis.com',me:'/v1/userinfo'},
 azure:{auth:'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',scope:'499b84ac-1321-427f-aa17-267ca6975798/.default offline_access',api:'https://dev.azure.com',me:''},
 github:{auth:'https://github.com/login/oauth/authorize',token:'https://github.com/login/oauth/access_token',scope:'',api:'https://api.github.com',me:'/user'},
 gitlab:{auth:'https://gitlab.com/oauth/authorize',token:'https://gitlab.com/oauth/token',scope:'read_api',api:'https://gitlab.com/api/v4',me:'/user'},
 bitbucket:{auth:'https://bitbucket.org/site/oauth2/authorize',token:'https://bitbucket.org/site/oauth2/access_token',scope:'',api:'https://api.bitbucket.org/2.0',me:'/user'}
};
export async function providerFetch(url,token,options={}){
 const r=await fetch(url,{...options,redirect:'manual',signal:AbortSignal.timeout(15000),headers:{'User-Agent':'DevOps-Intelligence',Accept:'application/json',Authorization:'Bearer '+token,...options.headers}});
 if(!r.ok)throw Error('Provider returned HTTP '+r.status+(r.status===403?' (check installation, permissions or quota)':''));
 return r.json();
}
function oauthClient(env,id){
 const prefix=id.toUpperCase();
 if(id==='gmail'&&!(env.GMAIL_CLIENT_ID&&env.GMAIL_CLIENT_SECRET))return {client:env.GOOGLE_CLIENT_ID,secret:env.GOOGLE_CLIENT_SECRET};
 return {client:env[prefix+'_CLIENT_ID'],secret:env[prefix+'_CLIENT_SECRET']};
}
export async function credentials(id,env,params){
 const {client,secret}=oauthClient(env,id);
 const body=new URLSearchParams({...params,...(id==='bitbucket'?{}:{client_id:client,client_secret:secret})});
 const r=await fetch(providers[id].token,{method:'POST',headers:{Accept:'application/json',...(id==='bitbucket'?{Authorization:'Basic '+btoa(client+':'+secret)}:{})},body,redirect:'manual',signal:AbortSignal.timeout(15000)});
 const value=await r.json();if(!r.ok||!value.access_token)throw Error('Provider authorization failed. Reconnect and check the callback configuration.');
 return {...value,expires_at:value.expires_in?Date.now()+value.expires_in*1000:null};
}
export async function discover(id,token,page,env,{size=30}={}){
 if(id==='azure'){
 const org=encode(env.AZURE_ORGANIZATION);
 const data=await providerFetch('https://dev.azure.com/'+org+'/_apis/projects?api-version=7.1&$top=30&$skip='+((page-1)*30),token);
 return data.value.map(p=>({external_id:p.id,name:p.name,description:p.description||'',repository_url:'https://dev.azure.com/'+org+'/'+encode(p.name)}));
 }
 const a=providers[id].api;
 const raw=await providerFetch(a+({github:'/user/repos?per_page='+size+'&sort='+(size===100?'full_name&direction=asc':'updated')+'&page=',gitlab:'/projects?membership=true&per_page=30&page=',bitbucket:'/repositories?role=member&pagelen=30&page='}[id])+page,token);
 return (raw.values instanceof Array?raw.values:raw).map(r=>({external_id:String(r.id??r.uuid),name:r.full_name||r.path_with_namespace,description:r.description||'',branch:r.default_branch||r.mainbranch?.name,repository_url:r.html_url||r.web_url||r.links?.html?.href}));
}
export async function fetchRuns(id,repo,page,token,env,cursor){
 if(id==='azure'){
 const url='https://dev.azure.com/'+encode(env.AZURE_ORGANIZATION)+'/'+encode(repo)+'/_apis/build/builds?api-version=7.1&$top=50'+(cursor?'&continuationToken='+encode(cursor):'');
 const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error('Azure DevOps returned HTTP '+res.status);
 const v=await res.json();const rows=v.value.map(b=>({external_id:String(b.id),pipeline:b.definition.name,started_at:b.startTime||b.queueTime,ended_at:b.finishTime||null,duration_s:b.startTime&&b.finishTime?(Date.parse(b.finishTime)-Date.parse(b.startTime))/1000:null,status:({succeeded:'success',partiallySucceeded:'failed',canceled:'cancelled',inProgress:'running',notStarted:'queued'}[b.result||b.status]||b.result||b.status),branch:b.sourceBranch,commit_sha:b.sourceVersion,actor:b.requestedFor?.displayName,trigger_type:b.reason,source_url:b._links?.web?.href}));
 rows.cursor=res.headers.get('x-ms-continuationtoken');return rows;
 }
 const path=repo.split('/').map(encode).join('/');
 const suffix={github:'/repos/'+path+'/actions/runs?per_page=50&page=',gitlab:'/projects/'+encode(repo)+'/pipelines?per_page=50&page=',bitbucket:'/repositories/'+path+'/pipelines/?pagelen=50&page='}[id];
 const result=await providerFetch(providers[id].api+suffix+page,token);
 const rows=result.workflow_runs||result.values||result;
 return rows.map(r=>{
   const status=String(r.conclusion||r.state?.result?.name||r.state?.name||r.status||'unknown').toLowerCase();
   const start=r.run_started_at||r.created_at||r.created_on,end=r.completed_on||(r.conclusion?r.updated_at:null);
   return {external_id:String(r.id??r.uuid),pipeline:r.name||r.target?.selector?.pattern||r.ref||repo,branch:r.head_branch||r.ref||r.target?.ref_name,commit_sha:r.head_sha||r.sha||r.target?.commit?.hash,
    status:({successful:'success',failure:'failed',error:'failed',stopped:'cancelled',canceled:'cancelled',in_progress:'running',pending:'queued',timed_out:'failed'}[status]||status),
    started_at:start,ended_at:end,duration_s:r.duration_in_seconds??(start&&end?Math.max(0,(Date.parse(end)-Date.parse(start))/1000):null),actor:r.actor?.login||r.creator?.display_name,trigger_type:r.event||r.source,source_url:r.html_url||r.web_url||r.links?.html?.href};
 });
}

