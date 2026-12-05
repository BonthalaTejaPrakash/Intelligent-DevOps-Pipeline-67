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
 const scoreControls=value=>'<output class="prediction-score">'+pct(value)+'</output>';

  const c=project.counts,measured=project.rows.length,failed=project.rows.filter(r=>r.status===1).length;
  const item=(label,value)=>'<div><dt>'+label+'</dt><dd>'+Number(value||0)+'</dd></div>';
  const counts=[['Total runs',c.total],['Successful',c.successful],['Failed',c.failed],['Running',c.running],['Queued',c.queued],['Cancelled',c.cancelled]];
  const activity=box('Repository activity','<dl class="prediction-metrics">'+counts.map(([label,value])=>item(label,value)).join('')+'</dl>'+
   '<p>'+measured+' completed runs with recorded duration available for analysis. '+failed+' of those failed.</p>'+
   (project.sync&&project.sync.state!=='done'?'<p>Latest import: '+safe(project.sync.state)+(project.sync.last_error?' &middot; '+safe(project.sync.last_error):'')+'</p>':''));
  const recent=box('Recent failures and logs','<p>Open a run to view the jobs and provider logs.</p>'+runTable(project.recent.slice(0,8))+
   action('history','View all repository runs','data-id="'+safe(modelProject)+'"'));
  const heading=activity;
  if(!m){
   const completed=Number(c.successful)+Number(c.failed);
   const observed=completed?scoreControls(c.failed/completed)+'<p>'+Number(c.failed)+' failures across '+completed+' successful or failed runs.</p>':'<p>No successful or failed runs recorded.</p>';
   return heading+box('Observed failure rate',observed+'<p>'+shortModel+'</p>')+recent;
  }
 const [tn,fp,fn,tp]=m.cm;
 const factors=['Recent failure rate','Recent pipeline duration','Recent failed tests','Recent deployment errors'];
 const steps=['Review recent failed runs and their job logs for recurring errors.','Compare the slowest stage with its usual timing and check runner capacity.','Review failed suites for shared state and repeat failures.','Check recent deployment failures and target health.'];
 const signals=m.impacts.filter(a=>a.value>0);
 const measure=(label,value)=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>';
 const metrics=[
  ['Accuracy',m.test?pct((tp+tn)/m.test):'&mdash;'],['Majority baseline',m.test?pct(m.baseline):'&mdash;'],
  ['Precision',tp+fp?pct(tp/(tp+fp)):'&mdash;'],['Recall',tp+fn?pct(tp/(tp+fn)):'&mdash;'],
  ['F1',2*tp+fp+fn?pct(2*tp/(2*tp+fp+fn)):'&mdash;'],['False-positive rate',fp+tn?pct(fp/(fp+tn)):'&mdash;']
 ];
 const score=box('Next-run failure estimate',scoreControls(m.prob)+'<p>Estimated from up to five recently completed runs. Missing test and deployment error counts are treated as zero.</p>'+btn('save','Save prediction'));
 const drivers=box('Factors increasing the estimate',signals.length?'<ul class="prediction-list">'+signals.map(a=>'<li><strong>'+factors[a.i]+'</strong><p>'+steps[a.i]+'</p></li>').join('')+'</ul>':'<p>No measured factor increased the estimate above the model baseline.</p>');
 const evaluation=box('Model evaluation','<p>'+m.train+' training examples and '+m.test+' later test examples. Classification threshold: 50%.</p><dl class="prediction-metrics">'+metrics.map(([label,value])=>measure(label,value)).join('')+'</dl><dl class="prediction-metrics prediction-counts">'+[['Correct failures',tp],['Missed failures',fn],['False alarms',fp],['Correct successes',tn]].map(([label,value])=>measure(label,value)).join('')+'</dl>');
 const history=box('Saved predictions',project.history.length?'<ul class="prediction-list">'+project.history.slice(-12).reverse().map(h=>'<li><strong>'+pct(h.prob)+'</strong><p>'+safe(date(h.at))+' &middot; '+Number(h.n)+' runs</p></li>').join('')+'</ul>':'<p>No saved predictions for this repository.</p>');
 return heading+'<div class="prediction-columns">'+score+drivers+'</div>'+evaluation+recent+history;
}
function successGauge(successful,completed){
 const available=completed>0,percent=available?100*successful/completed:0;
 return '<div class="success-gauge"><div class="gauge-arc" aria-hidden="true" style="--progress:'+percent+'%"></div><div class="gauge-label"><strong>'+(available?pct(successful/completed):'&mdash;')+'</strong><span>Success rate</span><small>'+(available?successful+' of '+completed+' successful or failed runs':'No successful or failed runs')+'</small></div></div>';
}
function optimization(){
  const stages=rank(),rows=project.rows,durations=rows.map(r=>r.duration).sort((a,b)=>a-b);
  const metrics=box('Repository baseline','<div class="baseline-metrics">'+successGauge(rows.filter(r=>r.status===0).length,rows.length)+'<div class="baseline-stats">'+stat('Completed runs measured',rows.length)+stat('Average duration',secs(rows.length?avg(durations):null))+stat('P95 duration',secs(durations[Math.ceil(durations.length*.95)-1]))+'</div></div>');
  const coverage=box('Stage timing coverage','<div class="stage-coverage">'+recordTable(['Stage','Runs with timing','Average','P95'],analysis.stages.map(s=>[s.name,s.n,secs(s.average),secs(s.p95)]))+'</div>');
  if(!stages.length)return metrics+coverage+box('Stage times needed','<p>Compare individual stages once at least one run has stage timings.</p>'+link('import','Import logs'));
  return metrics+coverage+box('Bottlenecks by average duration','<p>Highest average duration first. The 95th percentile highlights slow runs. Mark an action to add it to your workspace plan.</p>'+stages.map(s=>'<div class="rec" style="margin:10px 0"><div class="g" style="flex:1"><h3>'+s.name+'</h3><small>Average '+secs(s.average)+' · P95 '+secs(s.p95)+' · '+s.n+' observations</small><p>'+s.action+'</p><button class="btn" data-stage="'+s.name+'">'+(project.plans.includes(s.name)?'Remove from plan':'Add to plan')+'</button></div></div>').join(''));
}
function download(name,text,type){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function csv(rows){
  const header=['id','started_at','status','duration_s','checkout_s','build_s','test_s','deploy_s','test_failures','deploy_errors'];
  return [header,...rows.map(r=>[r.id,new Date(r.time).toISOString(),r.status?'failure':'success',r.duration,...r.seconds,r.tests,r.errors])].map(row=>row.map(c=>'"'+String(c??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
}
