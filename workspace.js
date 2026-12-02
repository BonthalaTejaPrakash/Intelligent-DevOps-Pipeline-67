const safe=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const secs=v=>v==null?'—':Math.round(v)+'s', pct=v=>(100*v).toFixed(1)+'%';
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
const date=v=>new Date(v).toLocaleString();
const btn=(a,t)=>'<button class="btn" data-action="'+a+'">'+t+'</button>';
const link=(r,t)=>'<a class="btn pri" href="#'+r+'">'+t+'</a>';
const stat=(t,v)=>'<div class="card stat"><small>'+t+'</small><b>'+v+'</b></div>';
const box=(t,body)=>'<section class="card"><div class="eyebrow"><span aria-hidden="true">—</span> '+safe(t.toUpperCase())+'</div><h2>'+safe(t)+'</h2>'+body+'</section>';
const metric=(t,v)=>'<div class="cb"><span class="g">'+t+'</span><b>'+v+'</b></div>';
const shortModel='Training needs at least 12 eligible historical examples in the training period, including both outcomes. Each example needs three earlier completed runs. Import more history to enable a prediction.';
function rank(){return analysis.stages.filter(s=>s.n>0).sort((a,b)=>b.average-a.average);}
function prediction(){
  const m=analysis.model;
  if(!m)return box('More history needed','<p>'+shortModel+'</p>'+link('import','Import logs'));
  const [tn,fp,fn,tp]=m.cm;
  const factors=['Recent failure rate','Recent pipeline duration','Recent failed tests','Recent deployment errors'];
  const steps=['Review recent failed runs and reproduce the first recurring error before merging.','Compare the slowest stage against its usual timing and verify runner capacity.','Rerun failing suites in isolation and investigate shared state before release.','Validate deployment configuration and run a health check on the target environment.'];
  const signals=m.impacts.filter(a=>a.value>0);
  return '<div class="grid g2">'+box('Next-run failure estimate','<h1 style="color:var(--accent)">'+pct(m.prob)+'</h1><p>Logistic regression v1 using up to five recently completed runs. Missing test and deployment error counts are treated as zero.</p>'+btn('save','Save prediction'))+box('Preventive actions',signals.length?signals.map(a=>'<p><strong>'+factors[a.i]+'</strong><br>'+steps[a.i]+'</p>').join(''):'<p>No measured feature increased this estimate above the model intercept. Check the latest changes before release.</p>')+'</div>'+box('Chronological evaluation','<p>Fitted on '+m.train+' examples. Tested on the final '+m.test+' examples at a 50% decision threshold.</p><div class="grid g4">'+stat('Accuracy',pct((tp+tn)/m.test))+stat('Majority baseline',pct(m.baseline))+stat('Precision',tp+fp?pct(tp/(tp+fp)):'—')+stat('Recall',tp+fn?pct(tp/(tp+fn)):'—')+'</div><p>F1 '+(2*tp+fp+fn?pct(2*tp/(2*tp+fp+fn)):'—')+' · False-positive rate '+(fp+tn?pct(fp/(fp+tn)):'—')+'</p><p>Correct failures '+tp+' · Missed failures '+fn+' · False alarms '+fp+' · Correct successes '+tn+'</p>')+box('Saved predictions',project.history.length?project.history.slice(-12).reverse().map(h=>metric(date(h.at)+' · '+h.n+' runs',pct(h.prob))).join(''):'<p>No saved predictions for this pipeline.</p>');
}
function optimization(){
  const stages=rank();if(!stages.length)return box('Stage times needed','<p>Include checkout_s, build_s, test_s or deploy_s in your logs to rank measured stages.</p>'+link('import','Import logs'));
  return box('Bottlenecks by average duration','<p>Highest average duration first. The 95th percentile highlights slow runs. Mark an action to add it to your workspace plan.</p>'+stages.map(s=>'<div class="rec" style="margin:10px 0"><div class="g" style="flex:1"><h3>'+s.name+'</h3><small>Average '+secs(s.average)+' · P95 '+secs(s.p95)+' · '+s.n+' observations</small><p>'+s.action+'</p><button class="btn" data-stage="'+s.name+'">'+(project.plans.includes(s.name)?'Remove from plan':'Add to plan')+'</button></div></div>').join(''));
}
function download(name,text,type){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function csv(rows){
  const header=['id','started_at','status','duration_s','checkout_s','build_s','test_s','deploy_s','test_failures','deploy_errors'];
  return [header,...rows.map(r=>[r.id,new Date(r.time).toISOString(),r.status?'failure':'success',r.duration,...r.seconds,r.tests,r.errors])].map(row=>row.map(c=>'"'+String(c??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
}
