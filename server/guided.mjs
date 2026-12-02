export const guidedNames=['jenkins','circleci','docker','redis','kubernetes'];
function endpoint(provider,env){
 const value=env[provider.toUpperCase()+'_URL'];
 if(provider==='circleci')return 'https://circleci.com';
 if(provider==='docker'&&!value)return 'https://registry-1.docker.io';
 if(!value)throw Error('Set the approved '+provider+' endpoint in deployment settings.');
 const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('A credential-free HTTPS endpoint is required.');
 return value.replace(/\/$/,'');
}
async function checked(provider,env,auth,path,options={}){
 const headers=provider==='circleci'?{'Circle-Token':auth.token}:{Authorization:auth.username?'Basic '+btoa(auth.username+':'+auth.token):'Bearer '+auth.token};
 const r=await fetch(endpoint(provider,env)+path,{...options,headers:{...headers,Accept:'application/json',...options.headers},redirect:'manual',signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error(provider+' validation returned HTTP '+r.status+'. Check access to the configured endpoint.');return r;
}
export async function validateGuided(p,env,data){
 if(!data.token||data.token.length>16000)throw Error('A provider credential is required.');
 if(p==='jenkins'){
 if(!data.username)throw Error('Enter your Jenkins username.');
 const who=await (await checked(p,env,data,'/whoAmI/api/json')).json();
 if(!who.authenticated||who.anonymous)throw Error('Jenkins requires an authenticated identity.');
 await checked(p,env,data,'/api/json?tree=jobs[name]');return who.name;
 }
 if(p==='circleci'){const v=await (await checked(p,env,data,'/api/v2/me')).json();return v.login||v.name;}
 if(p==='redis'){const v=await (await checked(p,env,data,'/ping')).json();if(v.result!=='PONG')throw Error('Redis PING did not return PONG.');return new URL(endpoint(p,env)).host;}
 if(p==='kubernetes'){const v=await (await checked(p,env,data,'/api/v1/namespaces/'+encodeURIComponent(env.KUBERNETES_NAMESPACE||'default')+'/pods?limit=1')).json();if(v.kind!=='PodList')throw Error('Pod-list validation failed.');return env.KUBERNETES_NAMESPACE||'default';}
 if(p==='docker'){const v=await checked(p,env,data,'/v2/_catalog?n=1');const list=await v.json();if(!Array.isArray(list.repositories))throw Error('Registry catalog unavailable.');return new URL(endpoint(p,env)).host;}
}
export async function jenkinsRepos(env,auth,page){
 const start=(page-1)*30;
 const data=await (await checked('jenkins',env,auth,'/api/json?tree='+encodeURIComponent('jobs[name,description,url,color]{'+start+','+(start+30)+'}'))).json();
 return (data.jobs||[]).filter(j=>j.color).map(j=>({name:j.name,external_id:j.name,repository_url:j.url,description:j.description||''}));
}
export async function jenkinsRuns(env,auth,repo,page){
 const offset=(page-1)*50;
 const build=await (await checked('jenkins',env,auth,'/job/'+encodeURIComponent(repo)+'/api/json?tree='+encodeURIComponent('builds[number,timestamp,duration,result,building,url]{'+offset+','+(offset+50)+'}'))).json();
 return (build.builds||[]).map(b=>({external_id:String(b.number),pipeline:repo,started_at:new Date(b.timestamp).toISOString(),ended_at:b.building?null:new Date(b.timestamp+b.duration).toISOString(),duration_s:b.building?null:b.duration/1000,status:b.building?'running':({SUCCESS:'success',FAILURE:'failed',UNSTABLE:'failed',ABORTED:'cancelled'}[b.result]||'unknown'),source_url:b.url}));
}
export async function jenkinsLog(env,auth,repo,id){
 if(!/^\d+$/.test(id))throw Error('Invalid build.');
 const res=await checked('jenkins',env,auth,'/job/'+encodeURIComponent(repo)+'/'+id+'/logText/progressiveText?start=0');
 return limitedText(res);
}
export async function limitedText(response){
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,text='',truncated=false;
 try{while(size<512000){const {done,value}=await reader.read();if(done)break;const take=value.subarray(0,512000-size);text+=decoder.decode(take,{stream:true});size+=take.length;if(take.length<value.length||size===512000){truncated=true;break;}}}
 finally{await reader.cancel();}return {text:text+decoder.decode(),truncated};
}

