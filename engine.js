// Runs in a dedicated Web Worker. Each project is a single pipeline.
const stages = ['checkout','build','test','deploy'];
const action = [
  'Use a shallow checkout when the build does not require full repository history.',
  'Cache dependencies using the lockfile hash and compare warm and cold builds.',
  'Shard independent test suites across workers and isolate repeatedly failing tests.',
  'Reuse a tested deployment artifact and check target health before rollout.'
];
const mean = values => values.reduce((a,b)=>a+b,0)/values.length;
function csvRows(text) {
  const rows=[]; let row=[], field='', quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"' && quoted && text[i+1]==='"'){field+='"';i++;}
    else if(c==='"'){quoted=!quoted;}
    else if(!quoted && c===','){row.push(field.trim());field='';}
    else if(!quoted && c==='\n'){row.push(field.trim());if(row.some(Boolean))rows.push(row);row=[];field='';}
    else field+=c;
  }
  if(quoted)throw Error('Unclosed quote in CSV.');
  row.push(field.trim());if(row.some(Boolean))rows.push(row);
  const headers=rows.shift()||[];
  return rows.map((r,i)=>{if(r.length!==headers.length)throw Error('Wrong column count on CSV row '+(i+2));return Object.fromEntries(headers.map((h,j)=>[h,r[j]]));});
}
function parse(text){
  text=text.trim().replace(/^\uFEFF/,'');
  let raw;
  if(/^[\[{]/.test(text)){
    try{const obj=JSON.parse(text);raw=Array.isArray(obj)?obj:obj.workflow_runs||obj.builds||[obj];}
    catch{try{raw=text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));}catch{throw Error('Invalid JSON or JSON Lines.');}}
  }else raw=csvRows(text);
  if(!Array.isArray(raw)||!raw.length||raw.length>20000)throw Error('Import between 1 and 20,000 runs at a time.');
  return raw.map((r,i)=>{
    const fail=m=>{throw Error('Record '+(i+1)+': '+m);};
    if(!r||typeof r!=='object')fail('expected a run object.');
    const id=String(r.id??r.number??'').trim();
    if(!id||id.length>150)fail('provide a run id (maximum 150 characters).');
    const result=String(r.conclusion??r.result??r.status??'').toLowerCase();
    const status={success:0,passed:0,failure:1,failed:1,unstable:1,timed_out:1}[result];
    if(typeof status!=='number')fail('provide a completed success or failure outcome.');
    const date=r.started_at??r.run_started_at??r.created_at??r.timestamp;
    const time=typeof date==='number'?date:Date.parse(date);
    if(!Number.isFinite(time)||!Number.isFinite(new Date(time).getTime()))fail('invalid start timestamp.');
    function numeric(v,name){
      if(v==null||v==='')return null;
      if(!['string','number'].includes(typeof v)||!Number.isFinite(+v)||+v<0)fail('invalid '+name);
      return +v;
    }
    const seconds=stages.map(s=>numeric(r[s+'_s']??r.stages?.[s],s));
    const duration=numeric(r.duration_s??(r.duration!=null?r.duration/1000:r.updated_at?(Date.parse(r.updated_at)-time)/1000:seconds.every(v=>v!==null)?seconds.reduce((a,b)=>a+b):null),'duration');
    if(duration===null)fail('provide duration_s or all four stage times.');
    return {id,time,status,duration,seconds,tests:numeric(r.test_failures,'test_failures'),errors:numeric(r.deploy_errors,'deploy_errors')};
  });
}
function features(previous){
  return [mean(previous.map(r=>r.status)),Math.log1p(mean(previous.map(r=>r.duration))),mean(previous.map(r=>Math.log1p(r.tests||0))),mean(previous.map(r=>Math.log1p(r.errors||0)))];
}
function analyse(rows){
  const data=[...rows].sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id));
  const samples=[];let end=0;
  // Use only outcomes known before the target starts, even for overlapping jobs.
  const completed=[...data].sort((a,b)=>(a.time+a.duration*1000)-(b.time+b.duration*1000));
  for(const r of data){
    while(end<completed.length && completed[end].time+completed[end].duration*1000<r.time)end++;
    if(end>=3)samples.push({x:features(completed.slice(Math.max(0,end-5),end)),y:r.status,start:r.time,finish:r.time+r.duration*1000});
  }
  const split=Math.floor(samples.length*.8),test=samples.slice(split),train=samples.slice(0,split).filter(s=>s.finish<(test[0]?.start??Infinity));
  const stageStats=stages.map((s,i)=>{
    const vs=data.map(r=>r.seconds[i]).filter(v=>v!==null).sort((a,b)=>a-b);
    return {name:s,n:vs.length,average:vs.length?mean(vs):null,p95:vs.length?vs[Math.ceil(vs.length*.95)-1]:null,action:action[i]};
  });
  const minimum=12;
  const failed=train.filter(example=>example.y===1).length;
  const readiness={minimum,training:train.length,successful:train.length-failed,failed,evaluation:test.length};
  const base={stages:stageStats,readiness,model:null};
  if(train.length<minimum||!readiness.successful||!readiness.failed)return base;
  const means=train[0].x.map((_,i)=>mean(train.map(s=>s.x[i])));
  const std=means.map((mu,i)=>Math.sqrt(mean(train.map(s=>(s.x[i]-mu)**2)))||1);
  const norm=x=>x.map((v,i)=>Math.max(-8,Math.min(8,(v-means[i])/std[i])));
  const weights=[0,0,0,0,0],sig=z=>1/(1+Math.exp(-z));
  const score=x=>sig(weights[0]+x.reduce((s,v,j)=>s+v*weights[j+1],0));
  const fit=train.map(s=>({...s,x:norm(s.x)}));
  for(let epoch=0;epoch<90;epoch++){
    const grad=[0,0,0,0,0];
    for(const s of fit){const err=score(s.x)-s.y;grad[0]+=err;s.x.forEach((v,i)=>grad[i+1]+=err*v);}
    weights.forEach((v,i)=>weights[i]-=.28*(grad[i]/fit.length+(i?.03*v:0)));
  }
  const cm=[0,0,0,0];for(const s of test)cm[s.y*2+Number(score(norm(s.x))>=.5)]++;
  const x=norm(features(completed.slice(-5))),prob=score(x);
  const impacts=x.map((v,i)=>({i,value:v*weights[i+1]})).sort((a,b)=>b.value-a.value);
  const majority=Number(mean(train.map(s=>s.y))>=.5);
  return {...base,model:{weights,means,std,features:features(completed.slice(-5)),prob,impacts,cm,train:train.length,test:test.length,baseline:test.filter(s=>s.y===majority).length/test.length}};
}
onmessage=e=>{
  try{const {op,input}=e.data;postMessage({value:op==='parse'?parse(input):analyse(input)});}
  catch(error){postMessage({error:error.message});}
};
