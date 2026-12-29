"use strict";
const $ = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (v,d=0) => Number(v).toLocaleString("en-US",{maximumFractionDigits:d,minimumFractionDigits:d});
const types = {gateway:"GW",service:"SV",cache:"RC",database:"DB",queue:"EQ",worker:"WK",external:"EX"};
const token = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const colors = {healthy:"#46d9b1",degraded:"#fbbf69",critical:"#f97082",offline:"#ac8cab"};
const state = {topology:null, scenarios:{}, runs:[], result:null, tick:0, selected:"db", playing:false,
  graph3d:false, timer:null, speed:1, zoom:1, chart:"availability", view:"lab", busy:false, saveTimer:null, trace:"all", faults:null};
let toastTimer, modalAction=null;
async function api(url, options={}) {
  let res = await fetch(url,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});
  let data = await res.json().catch(()=>({detail:"Unexpected server response"}));
  if(!res.ok) {
    const msg = Array.isArray(data.detail) ? data.detail.map(x=>x.msg).join("; ") : data.detail;
    throw Error(msg || "Request failed");
  }
  return data;
}
function notify(text, error=false) {
  $("toast").textContent=text; $("toast").className="show"+(error?" error":"");
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("toast").className="",3600);
}
const service = id => state.topology?.services.find(s=>s.id===id);
const frame = () => state.result?.frames?.[state.tick] || null;
const metric = id => frame()?.nodes[id];
const scenarioName = s => state.scenarios[s]?.name || s;
const timeText = n => `${String(Math.floor(n/60)).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`;

async function load() {
  try {
    await api("/api/health");
    $("api-text").textContent="Engine connected";
    let [w,s]=await Promise.all([api("/api/workspace"),api("/api/scenarios")]);
    state.topology=w.topology;state.runs=w.runs;state.scenarios=s;
    api("/api/account").then(paintAccount).catch(()=>{});
    state.selected=service("db")?"db":state.topology.entry;
    refreshTopology();
    $("target").value=state.selected;
    updateScenario(); renderHistory();
    await run({preview:true});
    const requested=new URLSearchParams(location.search).get("view");
    if(["lab","topology","composer","risk","studio","projects","history","traces","investigate"].includes(requested))switchView(requested);
    if(state.view==="lab"&&!state.graph3d) $("scene-toggle").click();
  } catch(err) { $("api-text").textContent="Engine unavailable";$("api-lamp").style.background=colors.critical;notify(err.message,true); }
}
function setSaveStatus(msg) {$("save-status").textContent=msg;}
async function persist(topology) {
  setSaveStatus("Saving…");
  try {await api("/api/workspace",{method:"PUT",body:JSON.stringify(topology)});setSaveStatus("Workspace saved");return true;}
  catch(e){setSaveStatus("Save failed");notify(e.message,true);return false;}
}
async function changeTopology(next, selected=state.selected) {
  if(state.busy){notify("Wait for the active rehearsal to finish.",true);return false;}
  stop();clearTimeout(state.saveTimer);
  if (!await persist(next)) return false;
  state.topology=next;state.selected=selected;state.result=null;state.tick=0;state.lastPayload=null;state.comparison=null;state.risk=null;state.faults=null;
  refreshTopology();updateFrame();updateScenario();renderAssessment();$("run-state").textContent="READY";
  notify("Topology saved. Run a rehearsal to compute new metrics.");
  return true;
}
function refreshTopology() {
  const tpl=state.topology;if(!tpl)return;
  $("workspace-name").textContent=tpl.name; $("graph-context").textContent=tpl.name+" · "+tpl.services.length+" components";
  $("graph-count").textContent=`${tpl.services.length} services · ${tpl.edges.length} links`;
  $("service-total").textContent=`of ${tpl.services.length} components`;
  let target=$("target").value;
  $("target").innerHTML=tpl.services.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  $("target").value=service(target)?target:(service(state.selected)?state.selected:tpl.entry);
  $("scene-service").innerHTML=tpl.services.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  if(!service(state.selected))state.selected=tpl.entry;
  sizeStage();
  makeNodes();
  drawEdges();
  updateInspector();drawMinimap();publishScene();
}
function sizeStage() {
  const wrap=$("stage-scroll"), stage=$("stage");
  if(!wrap.clientWidth||!wrap.clientHeight)return;
  const minW=innerWidth<=560?690:660, baseW=Math.max(wrap.clientWidth,minW);
  stage.style.width=Math.round(baseW*state.zoom)+"px";
  stage.style.height=Math.round(wrap.clientHeight*state.zoom)+"px";
  positionNodes();drawEdges();drawMinimap();
}
function nodePosition(s) {
  const stage=$("stage"), node=$("nodes").querySelector(`[data-node="${s.id}"]`);
  const w=node?.offsetWidth||112,h=node?.offsetHeight||61;
  return {left:18+s.x*Math.max(1,stage.clientWidth-w-36),top:14+s.y*Math.max(1,stage.clientHeight-h-47),w,h};
}
function positionNodes() {
  if(!state.topology)return;
  for(const s of state.topology.services) {
    const el=$("nodes").querySelector(`[data-node="${s.id}"]`);if(!el)continue;
    const p=nodePosition(s);el.style.left=p.left+"px";el.style.top=p.top+"px";
  }
}
function makeNodes() {
  $("nodes").textContent="";
  for(const s of state.topology.services) {
    const el=document.createElement("button");
    el.className="node healthy";el.dataset.node=s.id;el.setAttribute("aria-label","Inspect "+s.name);
    el.innerHTML=`<span class="node-title"><span class="node-type">${types[s.kind]}</span><span class="node-name">${esc(s.name)}</span><i class="dot healthy"></i></span><span class="node-sub"><span data-rps>— r/s</span><span data-replicas>${s.replicas}×</span></span><span class="node-meter"><i style="width:0"></i></span>`;
    $("nodes").append(el);
    el.addEventListener("click",()=>{state.selected=s.id;updateNodeStates();updateInspector();drawEdges();drawMinimap();});
    el.addEventListener("pointerdown",e=>{
      if(e.button!==0)return;
      const startX=e.clientX,startY=e.clientY, start=nodePosition(s);
      let moved=false;
      el.setPointerCapture(e.pointerId);
      const move=ev=>{
        const dx=ev.clientX-startX,dy=ev.clientY-startY;
        if(!moved&&Math.hypot(dx,dy)<5)return;
        moved=true;el.classList.add("dragging");
        const st=$("stage"), maxX=Math.max(1,st.clientWidth-start.w-36),maxY=Math.max(1,st.clientHeight-start.h-47);
        s.x=Math.max(0,Math.min(1,(start.left+dx-18)/maxX));s.y=Math.max(0,Math.min(1,(start.top+dy-14)/maxY));
        positionNodes();drawEdges();drawMinimap();
      };
      const end=async ()=>{
        el.removeEventListener("pointermove",move);el.removeEventListener("pointerup",end);el.removeEventListener("pointercancel",end);
        el.classList.remove("dragging");
        if(moved){state.selected=s.id;clearTimeout(state.saveTimer);state.saveTimer=setTimeout(()=>persist(state.topology),250);updateInspector();updateNodeStates();}
      };
      el.addEventListener("pointermove",move);el.addEventListener("pointerup",end);el.addEventListener("pointercancel",end);
    });
  }
  positionNodes();updateNodeStates();
}
function updateNodeStates() {
  if(!state.topology)return;
  for(const s of state.topology.services) {
    let el=$("nodes").querySelector(`[data-node="${s.id}"]`);if(!el)continue;
    let n=metric(s.id), status=n?.state||"healthy";
    el.className=`node ${status}${s.id===state.selected?" selected":""}${el.classList.contains("dragging")?" dragging":""}`;
    el.querySelector(".dot").className="dot "+status;
    el.querySelector("[data-rps]").textContent=n?fmt(n.rps)+" r/s":"— r/s";
    el.querySelector("[data-replicas]").textContent=(n?.replicas??s.replicas)+"×";
    el.querySelector(".node-meter i").style.width=Math.min(100,n?.utilization||0)+"%";
    el.title=`${s.name} · ${status}${n?" · "+fmt(n.error_rate,1)+"% errors":""}`;
  }
  applyTrace();filterServices();
}
function canvasCtx(canvas) {
  const rect=canvas.getBoundingClientRect(), dpr=Math.min(devicePixelRatio||1,2);
  const w=rect.width,h=rect.height;
  if(w<1||h<1)return null;
  const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
  if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
  const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);return {ctx,w,h};
}
function bezier(a,b,c,d,t){let u=1-t;return u*u*u*a+3*u*u*t*b+3*u*t*t*c+t*t*t*d;}
function drawEdges() {
  if(!state.topology)return;
  const c=canvasCtx($("edges-canvas"));if(!c)return;const {ctx}=c;const trace=traceGraph();
  for(const edge of state.topology.edges) {
    const s=service(edge.source),t=service(edge.target);if(!s||!t)continue;
    const a=nodePosition(s),b=nodePosition(t),dir=b.left>=a.left?1:-1;
    const x1=a.left+(dir===1?a.w:0),y1=a.top+a.h/2,x2=b.left+(dir===1?0:b.w),y2=b.top+b.h/2;
    const gap=Math.max(18,Math.abs(x2-x1)*.45),cx1=x1+dir*gap,cx2=x2-dir*gap;
    const ns=metric(s.id),nt=metric(t.id),impacted=nt&&nt.state!=="healthy";
    const col=impacted?colors[nt.state]:(ns&&ns.state==="healthy"?colors.healthy:token("--edge"));
    const active=state.trace==="all"||trace.links.has(edge.source+"|"+edge.target);
    ctx.globalAlpha=active?1:.16;ctx.strokeStyle=col+(active?"ba":"55");ctx.lineWidth=state.trace!=="all"&&active?2.5:1.7;ctx.setLineDash(impacted?[5,4]:[]);
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.bezierCurveTo(cx1,y1,cx2,y2,x2,y2);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle=col;ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-dir*7,y2-3.5);ctx.lineTo(x2-dir*7,y2+3.5);ctx.closePath();ctx.fill();
    if(ns&&ns.rps>0&&active&&ns.state!=="offline"){
      const phase=state.playing&&!reduceMotion.matches?performance.now()/1100:state.tick*.082;
      const tt=((phase+(edge.source.length+edge.target.length)*.039)%1);
      const xp=bezier(x1,cx1,cx2,x2,tt),yp=bezier(y1,y1,y2,y2,tt);
      ctx.beginPath();ctx.fillStyle=col;ctx.arc(xp,yp,3,0,Math.PI*2);ctx.fill();
    }
    ctx.globalAlpha=1;
  }
}
function updateScenario() {
  const sc=$("scenario").value, info=state.scenarios[sc];
  $("scenario-hint").textContent=info?.detail||"";
  $("target").disabled=!(info?.fault);$("edit-incident").hidden=sc!=="compound";
  if(sc==="compound")ensureFaults();
  const active=state.result?.scenario;
  $("event-window").textContent=!active?"No rehearsal yet":active==="baseline"?"No injected fault":active==="compound"?"Composed fault windows":active==="surge"?"Surge window 10–40s":"Fault window 10–35s";
  $("traffic-value").textContent=$("traffic").value;
  document.querySelectorAll("[data-preset]").forEach(b=>b.classList.toggle("chosen",b.dataset.preset===sc));
  renderTimelineSegments();
}
function setBadge(id, text, type="") {const el=$(id);el.textContent=text;el.className="mini-badge"+(type?" "+type:"");}
function updateFrame() {
  let f=frame();
  $("time-range").value=state.tick;
  $("clock").textContent=timeText(state.tick);
  if(!f) {
    for(const id of ["kpi-availability","kpi-latency","kpi-throughput","kpi-affected"]) $(id).textContent="—";
    setBadge("availability-tag","Not run");setBadge("latency-tag","Not run");setBadge("affected-tag","Not run");$("traffic-tag").textContent="—";
  } else {
    $("kpi-availability").innerHTML=fmt(f.availability,1)+'<span class="unit">%</span>';
    $("kpi-latency").innerHTML=fmt(f.latency_ms)+'<span class="unit"> ms</span>';
    $("kpi-throughput").innerHTML=fmt(f.throughput)+'<span class="unit"> r/s</span>';
    $("kpi-affected").textContent=f.affected;
    setBadge("availability-tag",f.availability>=99?"Healthy":f.availability>=80?"Degraded":"Critical",f.availability>=99?"":f.availability>=80?"warn":"bad");
    setBadge("latency-tag",f.latency_ms<250?"Nominal":f.latency_ms<600?"Elevated":"Slow",f.latency_ms<250?"":f.latency_ms<600?"warn":"bad");
    $("traffic-tag").textContent=fmt(f.traffic);
    setBadge("affected-tag",f.affected?"Affected":"All healthy",f.affected?"warn":"");
  }
  updateNodeStates();updateInspector();drawEdges();drawChart();drawSparks();drawMinimap();renderEvents();filterServices();
  $("graph-coordinates").textContent="T+"+timeText(state.tick)+" / "+timeText(state.result?.duration||60);
  publishScene();
}
function updateInspector() {
  let s=service(state.selected);if(!s)return;
  let m=metric(s.id),status=m?.state||"healthy";
  $("inspect-glyph").textContent=types[s.kind];$("inspect-name").textContent=s.name;$("inspect-kind").textContent=s.kind;
  $("inspector-dot").className="dot "+status;$("inspect-state").textContent=m?status:"Configured";$("inspect-state").className="state-pill "+status;
  $("inspect-replicas").textContent=(m?.replicas??s.replicas)+" / "+s.replicas;
  $("inspect-load").textContent=m?fmt(m.rps)+" r/s":"—";
  $("inspect-latency").textContent=m?fmt(m.latency_ms)+" ms":"—";
  $("inspect-capacity").textContent=fmt(m?.capacity_rps??s.capacity*s.replicas)+" r/s";
  $("util-value").textContent=m&&m.utilization!==null?fmt(m.utilization,1)+"%":"—";
  $("util-bar").style.width=(m?.state==="offline"?100:Math.min(100,m?.utilization||0))+"%";$("util-bar").style.background=m?.state==="offline"||m?.utilization>100?colors.critical:m?.utilization>=80?colors.degraded:colors.healthy;
  let edges=state.topology.edges.filter(e=>e.source===s.id||e.target===s.id);
  $("inspect-deps").innerHTML=edges.length?edges.map(e=>`<div class="dependency-row"><span>${e.source===s.id?"→":"←"} ${esc(service(e.source===s.id?e.target:e.source)?.name)} · ${fmt(e.fraction*100)}%</span><button data-remove-source="${esc(e.source)}" data-remove-target="${esc(e.target)}" aria-label="Remove link" title="Remove link">×</button></div>`).join(""):"No direct dependencies.";
}
function drawChart() {
  const c=canvasCtx($("chart"));if(!c)return;
  const {ctx,w,h}=c, padL=34,padR=5,padT=8,padB=8, plotW=w-padL-padR,plotH=h-padT-padB;
  let data=state.result?.frames||[];
  let m=state.chart, values=data.map(f=>f[m]);
  const baseline=$("show-baseline").checked?(state.result?.baseline_series||[]).map(f=>f[m]):[];
  let top=m==="availability"?100:Math.max(m==="latency_ms"?100:50, Math.ceil(Math.max(0,...values,...baseline)/50)*50);
  const px=i=>padL+i/Math.max(1,data.length-1)*plotW;
  const py=v=>padT+plotH-(v/top)*plotH;
  ctx.font="9px ui-monospace,monospace";ctx.textAlign="right";
  for(let i=0;i<=4;i++){let v=top*i/4,y=py(v);ctx.strokeStyle=token("--grid");ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(w-padR,y);ctx.stroke();ctx.fillStyle=token("--muted");ctx.fillText(fmt(v)+(m==="availability"?"%":""),padL-6,y+3);}
  if(!data.length){$("chart-label").textContent="No rehearsal yet";$("chart-active").textContent="Run a simulation to view metrics";return;}
  const sc=state.result.scenario;
  if(sc==="compound"){for(const fault of state.result.faults||[]){ctx.fillStyle=(fault.kind==="surge"?token("--cyan"):fault.kind==="outage"?colors.critical:colors.degraded)+"16";ctx.fillRect(px(fault.start),padT,px(fault.end)-px(fault.start),plotH);}}
  else if(sc!=="baseline"){let end=sc==="surge"?40:35;ctx.fillStyle=colors.degraded+"12";ctx.fillRect(px(10),padT,px(end)-px(10),plotH);ctx.strokeStyle=colors.degraded+"44";ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(px(10),padT);ctx.lineTo(px(10),h-padB);ctx.stroke();ctx.setLineDash([]);}
  const col=m==="latency_ms"?colors.degraded:m==="throughput"?token("--cyan"):colors.healthy;
  const grad=ctx.createLinearGradient(0,padT,0,h);grad.addColorStop(0,col+"35");grad.addColorStop(1,col+"03");
  ctx.beginPath();ctx.moveTo(px(0),h-padB);values.forEach((v,i)=>ctx.lineTo(px(i),py(v)));ctx.lineTo(px(values.length-1),h-padB);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
  ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(px(i),py(v)):ctx.moveTo(px(i),py(v)));ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke();
  if(baseline.length&&sc!=="baseline"){ctx.beginPath();baseline.forEach((v,i)=>i?ctx.lineTo(px(i),py(v)):ctx.moveTo(px(i),py(v)));ctx.strokeStyle=token("--muted")+"b0";ctx.setLineDash([5,4]);ctx.lineWidth=1.4;ctx.stroke();ctx.setLineDash([]);}
  let cursor=px(state.tick);ctx.strokeStyle=token("--muted")+"88";ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(cursor,padT);ctx.lineTo(cursor,h-padB);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=col;ctx.beginPath();ctx.arc(cursor,py(values[state.tick]||0),3.5,0,Math.PI*2);ctx.fill();
  $("chart-label").textContent={availability:"Request success (%)",latency_ms:"Modeled latency (ms)",throughput:"Successful requests/s"}[m];
  $("chart-active").textContent=`Full ${state.result.duration}s run · cursor at ${state.tick}s`;
}
function renderEvents() {
  const events=state.result?.events?.filter(e=>e.time<=state.tick)||[];
  $("event-count").textContent=events.length+" EVENTS";
  $("events").innerHTML=events.length?events.slice().reverse().map(e=>`<div class="event-row" tabindex="0" role="button" data-event-time="${e.time}" data-event-service="${esc(e.service)}"><time>${timeText(e.time)}</time><i class="dot ${e.kind==="recovery"?"healthy":esc(e.kind)}"></i><span>${esc(e.message)}</span></div>`).join(""):`<div class="event-empty"><span>No state transitions yet.</span><small>Advance the timeline to see changes.</small></div>`;
}
function renderAssessment() {
  renderSlo();
  let r=state.result;
  if(!r){$("assessment").innerHTML='<p class="field-hint">Run a simulation to see its impact.</p>';return;}
  let a=r.summary,b=r.baseline||a;
  const delta=a.availability-b.availability;
  $("assessment").innerHTML=`
    <article class="assessment-metric"><span>Overall success rate</span><strong style="color:${delta<0?colors.degraded:colors.healthy}">${fmt(a.availability,2)}%</strong><small>${fmt(delta,2)} pp vs steady traffic</small></article>
    <article class="assessment-metric"><span>Peak estimated latency</span><strong>${fmt(a.peak_latency_ms)} ms</strong><small>${a.peak_latency_ms>=b.peak_latency_ms?"+":""}${fmt(a.peak_latency_ms-b.peak_latency_ms)} ms vs baseline</small></article>
    <article class="assessment-metric"><span>Illustrative architecture cost</span><strong>$${fmt(a.cost_per_hour,3)}/hr</strong><small>Fixed sample unit costs; not cloud pricing.</small></article>
    <div class="finding-list">${a.bottlenecks.length?a.bottlenecks.map(x=>`<div class="finding"><i class="dot degraded"></i><div><b>${esc(x.name)} · ${esc(x.reason)}</b><p>${esc(x.recommendation)}</p></div><span>${(x.reason==="Injected outage"?"Capacity unavailable":fmt(x.peak_utilization,1)+"% peak load")}</span></div>`).join(""):`<div class="finding"><i class="dot healthy"></i><div><b>No local saturation or injected outages</b><p>Try higher incoming load or a dependency failure to explore the limits.</p></div></div>`}</div>`;
}
function stop(){clearInterval(state.timer);state.timer=null;state.playing=false;$("play").textContent="▶";$("play").setAttribute("aria-label","Play simulation");if(state.result)$("run-state").textContent=state.tick>=state.result.duration?"COMPLETE":"PAUSED";}
function start(){if(!state.result)return;if(state.tick>=state.result.duration)state.tick=0;state.playing=true;$("play").textContent="Ⅱ";$("play").setAttribute("aria-label","Pause simulation");$("run-state").textContent="RUNNING";clearInterval(state.timer);state.timer=setInterval(()=>{state.tick++;if(state.tick>=state.result.duration){state.tick=state.result.duration;stop();}updateFrame();},600/state.speed);}
function togglePlay(){state.playing?stop():start();}
async function run({preview=false}={}) {
  if(state.busy||!state.topology)return;
  state.busy=true;stop();$("run-main").disabled=true;$("run-side").disabled=true;$("run-state").textContent="COMPUTING";
  try{
    let sc=$("scenario").value;
    const request=payload();
    state.result=await api("/api/simulate"+(preview?"?record=false":""),{method:"POST",body:JSON.stringify(request)});state.lastPayload=request;
    state.tick=preview&&sc!=="baseline"?20:0;
    setTimelineDuration(state.result.duration);
    if(!preview)state.runs.unshift({id:state.result.id,created:state.result.created,scenario:sc,target:state.result.target,traffic:state.result.traffic,summary:state.result.summary,replayable:true});
    state.runs=state.runs.slice(0,15);renderHistory();updateFrame();renderAssessment();updateScenario();
    if(preview){$("run-state").textContent="PAUSED";} else if(["lab","topology"].includes(state.view)){start();notify("Rehearsal started. Scrub the timeline to inspect any second.");} else {notify("Rehearsal complete. Open Mission control to inspect results.");}
  }catch(e){notify(e.message,true);$("run-state").textContent="ERROR";}
  finally{state.busy=false;$("run-main").disabled=false;$("run-side").disabled=false;if(state.view==="composer")validateComposer();}
}
function renderHistory() {
  $("history-count").textContent=state.runs.length;
  let rows=state.runs.filter(r=>scenarioName(r.scenario).toLowerCase().includes($("history-search").value.toLowerCase())).map(r=>`<tr><td>${esc(new Date(r.created*1000).toLocaleString())}</td><td>${esc(scenarioName(r.scenario))}</td><td>${fmt(r.traffic)} r/s</td><td class="${r.summary.availability>=99?"good":"bad"}">${fmt(r.summary.availability,2)}%</td><td>${fmt(r.summary.peak_latency_ms)} ms</td><td>${r.summary.affected_services}</td><td>${fmt(r.summary.failed_requests)}</td><td><button class="btn outline tiny" data-replay="${esc(r.id)}" ${r.replayable?"":'disabled title="Recorded before replay support"'}>${r.replayable?"Replay ↗":"Summary only"}</button></td></tr>`).join("");
  $("history-list").innerHTML=rows?`<table class="history-table"><thead><tr><th>TIME</th><th>SCENARIO</th><th>BASE TRAFFIC</th><th>SUCCESS</th><th>PEAK LATENCY</th><th>AFFECTED</th><th>FAILED REQUESTS</th><th>REPLAY</th></tr></thead><tbody>${rows}</tbody></table>`:'<div class="event-empty">No saved rehearsals. Run your first experiment.</div>';
}
function switchView(view) {
  const prior=state.view;state.view=view;window.scrollTo({top:0,behavior:"instant"});document.querySelectorAll("[data-view]").forEach(x=>{const active=x.dataset.view===view;x.classList.toggle("active",active);if(active)x.setAttribute("aria-current","page");else x.removeAttribute("aria-current");});
  $("sidebar").classList.remove("open");
  $("lab-page").classList.toggle("hidden",!["lab","topology"].includes(view));$("history-page").classList.toggle("hidden",view!=="history");$("studio-page").classList.toggle("hidden",view!=="studio");
  $("composer-page").classList.toggle("hidden",view!=="composer");$("investigate-page").classList.toggle("hidden",view!=="investigate");
  if(!["lab","topology"].includes(view))setFocusMap(false);
  $("traces-page").classList.toggle("hidden",view!=="traces");$("risk-page").classList.toggle("hidden",view!=="risk");$("projects-page").classList.toggle("hidden",view!=="projects");
  if(!["lab","topology"].includes(view))publishScene(false);
  if(prior!==view&&!reduceMotion.matches){const active=document.querySelector(".page:not(.hidden)");active?.animate([{opacity:.5,transform:"translateY(8px)"},{opacity:1,transform:"translateY(0)"}],{duration:220,easing:"cubic-bezier(.2,.8,.2,1)"});}
  const url=new URL(location.href);if(url.pathname==="/workspace"){if(view==="lab")url.searchParams.delete("view");else url.searchParams.set("view",view);history.replaceState(null,"",url);}

  if(view==="topology"&&state.graph3d)$("scene-toggle").click();
  if(view==="investigate"){stop();$("crumb").textContent="Incident investigation";renderInvestigation();return;}
  if(view==="traces"){stop();$("crumb").textContent="Trace intelligence";return;}
  if(view==="composer"){stop();$("crumb").textContent="Incident composer";renderComposer();return;}
  if(view==="risk"){stop();$("crumb").textContent="Dependency risk";renderRisk();return;}
  if(view==="projects"){stop();$("crumb").textContent="Saved projects";renderProjects();return;}
  if(view==="studio"){stop();$("crumb").textContent="What-if studio";renderCompare();return;}
  if(view==="history"){stop();$("crumb").textContent="Run history";renderHistory();return;}
  $("crumb").textContent=view==="topology"?"Topology editor":"Simulation lab";
  $("page-title").innerHTML=(view==="topology"?"Architecture":"Mission control")+'<span class="title-period">.</span>';
  $("page-subtitle").textContent=view==="topology"?"Add services, connect dependencies and change replica capacity. Run a rehearsal to test your design.":"Rehearse failures, explore dependency impact and tune capacity before production.";
  requestAnimationFrame(()=>{sizeStage();updateFrame();});
}
function field(name,label,type,value,attrs="",options=null) {
  return `<div class="modal-field ${name==="name"?"full":""}"><label for="field-${name}">${esc(label)}</label>${options?`<select id="field-${name}" name="${name}">${options.map(o=>`<option value="${esc(o.value)}" ${String(o.value)===String(value)?"selected":""}>${esc(o.label)}</option>`).join("")}</select>`:`<input id="field-${name}" name="${name}" type="${type}" value="${esc(value)}" ${attrs}></div>`}${options?"</div>":""}`;
}
function openModal({title,eyebrow="TOPOLOGY",html,action=null,save="Save changes",remove=null}) {
  modalAction=action;$("modal-title").textContent=title;$("modal-eyebrow").textContent=eyebrow;$("modal-content").innerHTML=html;
  $("modal-foot").innerHTML=(remove?'<button type="button" class="btn ghost danger-btn" id="remove-service">Remove service</button>':"")+`<button class="btn outline" value="cancel">Cancel</button><button class="btn primary" id="modal-save" value="default">${esc(save)}</button>`;
  if(remove)$("remove-service").addEventListener("click",remove);
  $("modal").showModal();
}
function serviceDialog(existing=null) {
  if(!state.topology)return;
  if(!existing&&state.topology.services.length>=16){notify("This workspace supports up to 16 services.",true);return;}
  let s=existing||{name:"",kind:"service",replicas:2,capacity:180,latency:25};
  let opts=Object.keys(types).map(k=>({value:k,label:k[0].toUpperCase()+k.slice(1)}));
  const form='<div class="modal-fields">'+field("name","Service name","text",s.name,'required maxlength="36" placeholder="Inventory API"')+field("kind","Service type","text",s.kind,"",opts)+field("replicas","Replicas","number",s.replicas,'required min="1" max="30"')+field("capacity","Capacity / replica (r/s)","number",s.capacity,'required min="10" max="5000"')+field("latency","Base latency (ms)","number",s.latency,'required min="1" max="2000"')+"</div>";
  openModal({title:existing?"Configure "+existing.name:"Add a service",html:form,save:existing?"Save & apply":"Add service",action:async data=>{
    let next=clone(state.topology), updated={name:data.get("name").trim(),kind:data.get("kind"),replicas:+data.get("replicas"),capacity:+data.get("capacity"),latency:+data.get("latency")};
    if(!updated.name)throw Error("Service name is required.");
    let id=existing?.id;
    if(existing){Object.assign(next.services.find(n=>n.id===id),updated);}
    else{
      id="svc-"+Date.now().toString(36);
      const candidates=Array.from({length:16},(_,i)=>({x:(i%4)/3,y:Math.floor(i/4)/3}));
      const space=p=>Math.min(...next.services.map(s=>Math.hypot((s.x-p.x)*1.6,s.y-p.y)));
      candidates.sort((a,b)=>space(b)-space(a));
      next.services.push({id,...updated,...candidates[0]});
    }
    return await changeTopology(next,id);
  },remove:existing&&existing.id!==state.topology.entry?async ()=>{
    let next=clone(state.topology);next.services=next.services.filter(n=>n.id!==existing.id);next.edges=next.edges.filter(e=>e.source!==existing.id&&e.target!==existing.id);
    if(await changeTopology(next,next.entry))$("modal").close();
  }:null});
}
function edgeDialog() {
  if(!state.topology)return;let opts=state.topology.services.map(s=>({value:s.id,label:s.name}));
  openModal({title:"Connect dependencies",html:'<div class="modal-copy"><p>Requests from the source flow to its dependency. Set the fraction of admitted traffic that calls that service. Cycles are rejected.</p></div><div class="modal-fields">'+field("source","Source service","text",state.selected,"",opts)+field("target","Dependency","text",opts.find(x=>x.value!==state.selected)?.value,"",opts)+field("fraction","Traffic fraction (%)","number",100,'required min="1" max="100"')+"</div>",save:"Create link",action:async data=>{
    let next=clone(state.topology);next.edges.push({source:data.get("source"),target:data.get("target"),fraction:+data.get("fraction")/100});
    return await changeTopology(next,state.selected);
  }});
}
function guide() {openModal({title:"Rehearse, don't guess.",eyebrow:"SYSTEMTWIN GUIDE",html:`<div class="modal-copy"><p><b>1 · Design.</b> Add services, adjust replica capacity and connect request dependencies. Drag cards to lay out the architecture.</p><p><b>2 · Inject a fault.</b> Choose a service outage, capacity loss, slowdown or traffic surge. Set the incoming request rate.</p><p><b>3 · Observe.</b> Play or scrub 60 seconds of modeled request flow. Inspect any service, chart and event stream.</p><p><b>4 · Compare.</b> Review impact versus a steady scenario, change topology and run again. Export a JSON report.</p><p><b>Limit:</b> The model is deterministic and simplified. It is not a live cloud connection, pricing calculator or production SLA predictor.</p></div>`,save:"Got it"});}
$("modal-form").addEventListener("submit",async e=>{
  e.preventDefault();if(e.submitter?.value==="cancel"||!modalAction){$("modal").close();return;}
  e.submitter.disabled=true;try{let ok=await modalAction(new FormData(e.currentTarget));if(ok)$("modal").close();}
  catch(err){notify(err.message,true);}finally{e.submitter.disabled=false;}
});
$("scenario").addEventListener("change",updateScenario);$("traffic").addEventListener("input",updateScenario);
$("target").addEventListener("change",()=>{if(service($("target").value)){state.selected=$("target").value;updateInspector();updateNodeStates();}});
$("run-main").onclick=()=>run();$("run-side").onclick=()=>run();$("play").onclick=togglePlay;
$("restart").onclick=()=>{stop();state.tick=0;updateFrame();};
$("speed").onclick=()=>{state.speed=state.speed===1?2:state.speed===2?4:1;$("speed").textContent=state.speed+"×";if(state.playing){stop();start();}};
$("time-range").addEventListener("input",()=>{stop();state.tick=+($("time-range").value);updateFrame();});
$("chart-tabs").addEventListener("click",e=>{let key=e.target.dataset.chart;if(!key)return;state.chart=key;document.querySelectorAll("[data-chart]").forEach(b=>b.classList.toggle("selected",b.dataset.chart===key));drawChart();});
function zoom(delta){state.zoom=Math.max(.8,Math.min(1.7,state.zoom+delta));$("zoom-label").textContent=Math.round(state.zoom*100)+"%";sizeStage();}
$("zoom-in").onclick=()=>zoom(.15);$("zoom-out").onclick=()=>zoom(-.15);$("fit").onclick=()=>{state.zoom=1;$("zoom-label").textContent="100%";sizeStage();$("stage-scroll").scrollTo(0,0);};
$("add-service").onclick=()=>serviceDialog();$("edit-service").onclick=()=>serviceDialog(service(state.selected));$("add-edge").onclick=edgeDialog;
$("inspect-deps").addEventListener("click",async e=>{if(!e.target.dataset.removeSource)return;let next=clone(state.topology);next.edges=next.edges.filter(n=>n.source!==e.target.dataset.removeSource||n.target!==e.target.dataset.removeTarget);await changeTopology(next);});
$("reset-topology").onclick=()=>openModal({title:"Reset the architecture?",html:'<div class="modal-copy">Your current topology will be replaced with the Commerce API template. Saved run summaries stay in history.</div>',save:"Reset topology",action:async()=>changeTopology(await api("/api/template"),"db")});
$("guide-button").onclick=guide;$("profile").onclick=accountDialog;
$("mobile-toggle").onclick=()=>$("sidebar").classList.toggle("open");
document.querySelectorAll("[data-view]").forEach(el=>el.onclick=()=>switchView(el.dataset.view));
$("clear-history").onclick=()=>openModal({title:"Clear run history?",html:'<div class="modal-copy">This removes the saved run summaries for your current session.</div>',save:"Clear history",action:async()=>{await api("/api/runs",{method:"DELETE"});state.runs=[];renderHistory();notify("Run history cleared.");return true;}});
$("download").onclick=reportDialog;
document.addEventListener("keydown", e=>{if(e.code==="Space"&&!$("modal").open&&["lab","topology"].includes(state.view)&&!["INPUT","SELECT","TEXTAREA","BUTTON"].includes(document.activeElement?.tagName)){e.preventDefault();togglePlay();}});
new ResizeObserver(()=>{sizeStage();drawChart();}).observe($("stage-scroll"));
new ResizeObserver(drawChart).observe($("chart"));
// Interactive studio and keyboard-driven workspace tools.
function payload(){const sc=$("scenario").value;return {topology:clone(state.topology),scenario:sc,target:state.scenarios[sc]?.fault?$("target").value:null,traffic:Number($("traffic").value),duration:60,faults:sc==="compound"?clone(ensureFaults()):[]};}
function renderSlo(){
  const r=state.result, el=$("slo-summary");
  if(!r){el.innerHTML="";return;}
  const target=Number($("slo").value);
  const actual=r.summary.availability, passed=actual>=target;
  const frames=r.frames.filter(f=>f.availability<target).length;
  el.innerHTML='<span class="slo-pill '+(passed?'':'fail')+'">'+(passed?'✓ Objective met':'! Objective missed')+'</span><span class="slo-detail">Modeled '+fmt(actual,2)+'% success vs '+target+'% objective · '+frames+' of '+r.frames.length+' sampled seconds below target</span>';
}
function filterServices(){
  const q=$("service-search").value.trim().toLowerCase();
  document.querySelectorAll("[data-node]").forEach(el=>{
    const s=service(el.dataset.node), match=s&&(s.name+" "+s.kind).toLowerCase().includes(q);
    el.classList.toggle("search-hidden",!!q&&!match);el.classList.toggle("search-match",!!q&&match);
  });
}
function downloadFile(name,data,type="application/json"){
  const url=URL.createObjectURL(new Blob([data],{type}));
  const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function exportTopology(){if(state.topology)downloadFile("systemtwin-topology.json",JSON.stringify(state.topology,null,2));else notify("Workspace is still loading.",true);}
async function templateDialog(){
  try{
    let items=await api("/api/templates");
    openModal({title:"Architecture templates",eyebrow:"START FROM A BLUEPRINT",html:'<p class="modal-copy">Choose a modeled system. This replaces your current topology, but preserves existing run summaries.</p><div class="template-list">'+items.map(t=>'<button class="template-option" type="button" data-template="'+esc(t.id)+'"><span class="service-glyph">'+(t.id==="ml"?"ML":t.id==="streaming"?"ST":"CO")+'</span><div><b>'+esc(t.name)+'</b><small>'+esc(t.description)+'</small></div><span>→</span></button>').join("")+'</div>',save:"Close"});
    $("modal-content").querySelectorAll("[data-template]").forEach(b=>b.onclick=async()=>{
      const item=items.find(t=>t.id===b.dataset.template);
      if(await changeTopology(item.topology,item.topology.entry)){$("modal").close();$("target").value=state.topology.services.find(n=>n.kind==="database")?.id||state.topology.entry;switchView("lab");await run({preview:true});}
    });
  }catch(e){notify(e.message,true);}
}
function renderCompare(){
  if(!state.topology)return;
  const p=payload();
  $("compare-context").innerHTML='<span>'+esc(state.topology.name)+'</span><span>'+esc(scenarioName(p.scenario))+'</span><span>'+fmt(p.traffic)+' req/s</span>';
  const r=state.comparison, el=$("compare-results");
  if(!r||r.key!==JSON.stringify(p)){el.innerHTML='<div class="event-empty">Run a comparison to explore possible upgrades.</div>';return;}
  const b=r.data.baseline;
  el.innerHTML='<div class="studio-baseline"><b>Current design</b><span>Success <strong>'+fmt(b.availability,2)+'%</strong></span><span>Peak latency <strong>'+fmt(b.peak_latency_ms)+' ms</strong></span><span>Illustrative cost <strong>$'+fmt(b.cost_per_hour,3)+'/hr</strong></span></div><div class="compare-grid">'+r.data.candidates.map((c,i)=>'<article class="strategy '+(i===0&&(c.gain_pp>0||c.latency_saved_ms>0)?"best":"")+'"><h3>'+esc(c.label)+'</h3><span class="gain '+(c.gain_pp<0?"negative":"")+'">'+(c.gain_pp>=0?"+":"")+fmt(c.gain_pp,2)+' pp success</span><div class="strategy-numbers"><div><small>Success</small><strong>'+fmt(c.summary.availability,2)+'%</strong></div><div><small>Peak latency</small><strong>'+fmt(c.summary.peak_latency_ms)+'ms</strong></div></div><p class="muted">'+(c.latency_saved_ms>=0?fmt(c.latency_saved_ms)+" ms less latency":fmt(-c.latency_saved_ms)+" ms more latency")+' · +$'+fmt(c.extra_cost,3)+'/hr</p><button class="btn secondary fill" data-apply-strategy="'+i+'">Apply to topology ↗</button></article>').join("")+'</div><p class="studio-note">'+esc(r.data.notice)+'</p>';
  el.querySelectorAll("[data-apply-strategy]").forEach(btn=>btn.onclick=()=>{const c=r.data.candidates[Number(btn.dataset.applyStrategy)];openModal({title:"Apply "+c.label+"?",eyebrow:"WHAT-IF STRATEGY",html:'<p class="modal-copy">Replace the configured replica counts with this modeled alternative, then run a new rehearsal.</p>',save:"Apply strategy",action:async()=>{const next=clone(state.topology);for(const change of c.changes){const node=next.services.find(n=>n.id===change.id);if(node)node.replicas=change.replicas;}const ok=await changeTopology(next);if(ok)switchView("lab");return ok;}});});
}
async function compareRun(){
  if(!state.topology||state.busy)return;
  const b=$("compare-run"), p=payload(),key=JSON.stringify(p);
  b.disabled=true;b.textContent="Comparing…";$("compare-results").innerHTML='<div class="event-empty">Computing modeled alternatives…</div>';
  try{const data=await api("/api/compare",{method:"POST",body:key});state.comparison={key,data};renderCompare();notify("Strategy comparison complete.");}
  catch(e){notify(e.message,true);$("compare-results").innerHTML='<div class="event-empty">Comparison failed. Try again.</div>';}
  finally{b.disabled=false;b.textContent="◇ Compare strategies";}
}
function commandPalette(){
  const commands=[
    ["Run rehearsal","▶",()=>{switchView("lab");run();}],
    ["Open topology editor","⌘",()=>switchView("topology")],
    ["Explore what-if alternatives","◇",()=>switchView("studio")],
    ["Compose a multi-fault incident","⏱",()=>switchView("composer")],
    ["Scan dependency risk","◉",()=>switchView("risk")],
    ["Investigate incident impact","⦿",()=>switchView("investigate")],
    ["Open saved projects","▤",()=>switchView("projects")],
    ["Import OpenTelemetry traces","⇡",()=>switchView("traces")],
    ["Account and session","◎",accountDialog],
    ["Browse architecture templates","▦",templateDialog],
    ["Import topology JSON","↑",()=>$("import-file").click()],
    ["Export topology JSON","↓",exportTopology],
    ["View run history","◷",()=>switchView("history")],
    ["Find a service","⌕",()=>{switchView("lab");$("service-search").focus();}]
  ];
  openModal({title:"Quick actions",eyebrow:"COMMAND PALETTE",html:'<input class="palette-search" id="palette-search" placeholder="Type an action…" aria-label="Search actions"><div class="palette-list" id="palette-list"></div>',save:"Close"});
  const paint=()=>{$("palette-list").innerHTML=commands.map((c,i)=>({c,i})).filter(x=>x.c[0].toLowerCase().includes($("palette-search").value.toLowerCase())).map(x=>'<button type="button" class="palette-option" data-command="'+x.i+'"><span class="quick-icon">'+x.c[1]+'</span><b>'+x.c[0]+'</b><kbd>↵</kbd></button>').join("");$("palette-list").querySelectorAll("[data-command]").forEach(b=>b.onclick=()=>{const c=commands[+b.dataset.command];$("modal").close();c[2]();});};
  $("palette-search").addEventListener("input",paint);$("palette-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("palette-list").querySelector("button")?.click();}});paint();$("palette-search").focus();
}
$("command").onclick=commandPalette;
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();if(!$("modal").open)commandPalette();}});
$("templates").onclick=templateDialog;
$("compare-run").onclick=compareRun;
$("slo").onchange=renderSlo;
$("service-search").oninput=filterServices;
$("history-search").oninput=renderHistory;
$("history-export").onclick=()=>{if(!state.runs.length){notify("No saved runs.");return;}let rows=[["scenario","traffic_rps","success_percent","peak_latency_ms","failed_requests"],...state.runs.map(r=>[r.scenario,r.traffic,r.summary.availability,r.summary.peak_latency_ms,r.summary.failed_requests])];downloadFile("systemtwin-history.csv",rows.map(r=>r.join(",")).join("\n"),"text/csv");};
document.querySelectorAll("[data-preset]").forEach(b=>b.onclick=()=>{$("scenario").value=b.dataset.preset;updateScenario();});
$("import-file").onchange=async e=>{const f=e.target.files?.[0];e.target.value="";if(!f)return;if(f.size>200000){notify("Topology file is too large.",true);return;}try{const data=JSON.parse(await f.text()),next=data?.topology||data;if(!next||typeof next!=="object"||!Array.isArray(next.services))throw Error("Invalid topology");openModal({title:"Import topology?",eyebrow:"WORKSPACE",html:'<p class="modal-copy">Replace your current topology with '+esc(next.name||"the uploaded topology")+'. The backend will validate the graph.</p>',save:"Import",action:async()=>{const ok=await changeTopology(next,next.entry);if(ok)switchView("lab");return ok;}});}catch(err){notify("Invalid JSON file.",true);}};
const jumpEvent=e=>{const row=e.target.closest("[data-event-time]");if(!row||!state.result)return;stop();state.tick=Number(row.dataset.eventTime);state.selected=row.dataset.eventService;updateFrame();};
$("events").onclick=jumpEvent;$("events").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();jumpEvent(e);}};
$("chart").onclick=e=>{if(!state.result)return;const r=e.currentTarget.getBoundingClientRect();stop();state.tick=Math.max(0,Math.min(state.result.duration,Math.round((e.clientX-r.left-34)/(r.width-39)*state.result.duration)));updateFrame();};
function setTheme(value,redraw=true){
  const theme=["light","dark","graphite"].includes(value)?value:"light";
  document.documentElement.dataset.theme=theme;$("theme").value=theme;
  try{localStorage.setItem("systemtwin.appearance.v06",theme);}catch(e){}
  Object.assign(colors,{healthy:token("--green"),degraded:token("--amber"),critical:token("--red"),offline:token("--offline")});
  document.querySelector('meta[name="theme-color"]').content=token("--bg");
  if(redraw){drawEdges();drawChart();drawMinimap();drawSparks();if(state.result){updateFrame();renderAssessment();}}
}
function riskPayload(){
  return {...payload(),scenario:"baseline",target:null,faults:[]};
}
function renderRisk(){
  if(!state.topology)return;
  const p=riskPayload(),r=state.risk?.key===JSON.stringify(p)?state.risk.data:null;
  $("risk-name").textContent=state.topology.name;$("risk-services").textContent=state.topology.services.length;
  $("risk-traffic").textContent=fmt(p.traffic);$("risk-baseline").textContent=r?fmt(r.baseline.availability,2)+"%":"—";
  $("risk-export").disabled=!r;
  const box=$("risk-results");
  if(!r){box.innerHTML='<div class="event-empty">Run a scan to evaluate every service against the same baseline.</div>';return;}
  const max=Math.max(1,...r.rows.map(x=>x.loss_pp));
  box.innerHTML='<div class="risk-table-wrap"><table class="risk-table"><thead><tr><th>COMPONENT</th><th>SUCCESS LOSS</th><th>BLAST RADIUS</th><th>ADDITIONAL FAILED REQUESTS</th><th>WORST SUCCESS</th><th>REHEARSE</th></tr></thead><tbody>'+r.rows.map(row=>`<tr><td><div class="risk-name"><span class="service-glyph">${types[row.kind]}</span><div><strong>${esc(row.name)}</strong><small>${esc(row.kind)}</small></div></div></td><td><span class="risk-loss ${row.loss_pp<=0?"zero":""}">${fmt(row.loss_pp,2)} pp</span><div class="risk-bar"><i style="width:${Math.max(0,100*row.loss_pp/max)}%"></i></div></td><td><strong>${row.blast_radius} / ${r.rows.length}</strong><small class="risk-details">${esc(row.affected.join(", ")||"No changed services")}</small></td><td>${fmt(row.extra_failed_requests)}</td><td>${fmt(row.worst_availability,2)}%</td><td><button class="btn outline tiny" data-rehearse="${esc(row.id)}">Test outage →</button></td></tr>`).join("")+'</tbody></table></div>';
  box.querySelectorAll("[data-rehearse]").forEach(b=>b.onclick=()=>{switchView("lab");$("scenario").value="outage";$("target").value=b.dataset.rehearse;state.selected=b.dataset.rehearse;updateScenario();run();});
}
async function scanRisk(){
  if(!state.topology)return;
  const b=$("risk-run"),key=JSON.stringify(riskPayload());b.disabled=true;b.textContent="Scanning…";$("risk-results").innerHTML='<div class="event-empty">Evaluating independent failures…</div>';
  try{const data=await api("/api/risk",{method:"POST",body:key});state.risk={key,data};renderRisk();notify("Risk scan complete.");}
  catch(e){$("risk-results").innerHTML='<div class="event-empty">Risk scan failed. Try again.</div>';notify(e.message,true);}
  finally{b.disabled=false;b.textContent="Run risk scan";}
}
$("risk-run").onclick=scanRisk;
const csvCell=value=>'"'+String(value??"").replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"';
$("risk-export").onclick=()=>{if(!state.risk)return;const rows=[["component","type","success_loss_pp","blast_radius","extra_failed_requests","worst_success_pct","affected_services"],...state.risk.data.rows.map(r=>[r.name,r.kind,r.loss_pp,r.blast_radius,r.extra_failed_requests,r.worst_availability,r.affected.join("; ")])];downloadFile("systemtwin-risk.csv",rows.map(row=>row.map(csvCell).join(",")).join("\n"),"text/csv");};
let projectListVersion=0;
async function renderProjects(){
  const box=$("project-list"),version=++projectListVersion;box.innerHTML='<div class="event-empty">Loading architectures…</div>';
  try{
    const items=await api("/api/projects");if(version!==projectListVersion)return;
    box.innerHTML=items.length?items.map((p,i)=>`<article class="project-card"><div><h3>${esc(p.name)}</h3><p>${esc(new Date(p.created*1000).toLocaleString())}</p></div><p>${p.topology.services.length} services · ${p.topology.edges.length} dependencies</p><div class="project-actions"><button class="btn primary tiny" data-open="${i}">Open project</button><button class="btn outline tiny" data-backup="${i}">JSON</button><button class="btn ghost tiny danger-btn" data-delete="${i}">Remove</button></div></article>`).join(""):'<div class="event-empty">No saved architectures yet. Save your current project to start a library.</div>';
    box.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>{const p=items[+b.dataset.open];openModal({title:"Open "+p.name+"?",html:'<p class="modal-copy">This replaces your active topology. Saved snapshots are unchanged.</p>',save:"Open project",action:async()=>{if(await changeTopology(p.topology,p.topology.entry)){switchView("lab");await run({preview:true});return true;}return false;}});});
    box.querySelectorAll("[data-backup]").forEach(b=>b.onclick=()=>downloadFile("systemtwin-topology.json",JSON.stringify(items[+b.dataset.backup].topology,null,2)));
    box.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>{const p=items[+b.dataset.delete];openModal({title:"Remove "+p.name+"?",html:'<p class="modal-copy">Only this saved snapshot will be removed.</p>',save:"Remove snapshot",action:async()=>{await api("/api/projects/"+p.id,{method:"DELETE"});await renderProjects();notify("Snapshot removed.");return true;}});});
  }catch(e){if(version===projectListVersion)box.innerHTML='<div class="event-empty">Unable to load saved projects.</div>';notify(e.message,true);}
}
$("save-project").onclick=()=>{
  if(!state.topology)return;
  openModal({title:"Save architecture",eyebrow:"PROJECT LIBRARY",html:'<p class="modal-copy">Save a separate snapshot of your current topology.</p>'+field("name","Project name","text",state.topology.name,'required maxlength="60"'),save:"Save snapshot",action:async data=>{const topology=clone(state.topology);topology.name=data.get("name").trim();if(!topology.name)throw Error("Enter a project name.");await api("/api/projects",{method:"POST",body:JSON.stringify({topology})});await renderProjects();notify("Project saved.");return true;}});
};
$("project-import").onclick=()=>$("import-file").click();
function reportDialog(){
  if(!state.result){notify("Run a simulation to export a report.",true);return;}
  const r=state.result,s=r.summary;
  const report={product:"SystemTwin",model:"deterministic-v1",notice:"Simulated results, not production telemetry.",topology:state.lastPayload?.topology||state.topology,run:r};
  openModal({title:"Rehearsal report",eyebrow:"SYSTEMTWIN",html:`<article id="print-report"><h2>${esc(state.lastPayload?.topology.name||state.topology.name)}</h2><p class="modal-copy">${esc(scenarioName(r.scenario))} · ${fmt(r.traffic)} req/s · ${r.duration}s</p><div class="report-summary"><div><small>Average success</small><strong>${fmt(s.availability,2)}%</strong></div><div><small>Peak latency</small><strong>${fmt(s.peak_latency_ms)} ms</strong></div><div><small>Failed requests</small><strong>${fmt(s.failed_requests)}</strong></div><div><small>Affected services</small><strong>${s.affected_services}</strong></div></div><h3>Assessment</h3><p class="modal-copy">Baseline success: ${fmt(r.baseline?.availability??s.availability,2)}%. Worst success: ${fmt(s.worst_availability,2)}% at second ${s.worst_time}.</p>${s.bottlenecks.map(b=>`<p class="modal-copy"><b>${esc(b.name)}</b> — ${esc(b.reason)}. ${esc(b.recommendation)}</p>`).join("")}<p class="modal-copy"><b>Model limitations:</b> These are simulated values, not live production metrics. Cost estimates are illustrative.</p></article><div class="project-actions"><button type="button" class="btn outline" id="report-json">Download JSON</button><button type="button" class="btn primary" id="report-pdf">Download PDF</button><button type="button" class="btn outline" id="report-print">Print</button></div>`,save:"Close"});
  $("report-json").onclick=()=>downloadFile("systemtwin-rehearsal-"+r.id+".json",JSON.stringify(report,null,2));
  $("report-pdf").onclick=async()=>{const button=$("report-pdf");if(!state.lastPayload)return;button.disabled=true;button.textContent="Generating…";try{const res=await fetch("/api/report.pdf",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(state.lastPayload)});if(!res.ok)throw Error("Report generation failed.");downloadFile("systemtwin-report.pdf",await res.blob(),"application/pdf");notify("PDF generated.");}catch(err){notify(err.message,true);}finally{button.disabled=false;button.textContent="Download PDF";}};
  $("report-print").onclick=()=>{document.body.classList.add("printing");window.print();document.body.classList.remove("printing");};
}
$("theme").onchange=e=>setTheme(e.target.value);
let initialTheme="light";try{initialTheme=localStorage.getItem("systemtwin.appearance.v06")||"light";}catch(e){}
setTheme(initialTheme,false);
// Interactive network lens and timeline controls.
const reduceMotion=matchMedia("(prefers-reduced-motion: reduce)");
function traceGraph(){
  const nodes=new Set([state.selected]),links=new Set(),todo=[state.selected];
  if(!state.topology||state.trace==="all")return {nodes,links};
  while(todo.length){
    const id=todo.shift();
    for(const e of state.topology.edges){
      const other=state.trace==="up"&&e.target===id?e.source:state.trace==="down"&&e.source===id?e.target:null;
      if(!other)continue;
      links.add(e.source+"|"+e.target);
      if(!nodes.has(other)){nodes.add(other);todo.push(other);}
    }
  }
  return {nodes,links};
}
function applyTrace(){
  if(!state.topology)return;
  const {nodes,links}=traceGraph();
  $("nodes").querySelectorAll("[data-node]").forEach(el=>{
    el.classList.toggle("trace-dim",state.trace!=="all"&&!nodes.has(el.dataset.node));
    el.classList.toggle("trace-path",state.trace!=="all"&&nodes.has(el.dataset.node));
  });
  const name=service(state.selected)?.name||"Service";
  $("trace-caption").textContent=state.trace==="all"?"Select a service to trace dependencies":name+" · "+(nodes.size-1)+" "+(state.trace==="up"?"upstream callers":"downstream dependencies")+" · "+links.size+" links";
}
document.querySelectorAll("[data-trace]").forEach(b=>b.onclick=()=>{
  state.trace=b.dataset.trace;
  document.querySelectorAll("[data-trace]").forEach(x=>{const active=x===b;x.classList.toggle("selected",active);x.setAttribute("aria-pressed",String(active));});
  applyTrace();drawEdges();
});
function setFocusMap(active){
  active=!!active&&["lab","topology"].includes(state.view);
  $("lab-page").classList.toggle("map-focus",active);$("focus-map").setAttribute("aria-pressed",String(active));$("focus-map").setAttribute("aria-label",active?"Exit expanded infrastructure map":"Expand infrastructure map");
  if(active)window.scrollTo({top:0,behavior:reduceMotion.matches?"instant":"smooth"});
  requestAnimationFrame(()=>{sizeStage();drawEdges();});
}
$("focus-map").onclick=()=>setFocusMap(!$("lab-page").classList.contains("map-focus"));
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("lab-page").classList.contains("map-focus")&&!$("modal").open)setFocusMap(false);});
$("inject-selected").onclick=()=>{if(!service(state.selected))return;$("scenario").value="outage";$("target").value=state.selected;updateScenario();run();};
function jumpTransition(dir){
  if(!state.result)return;
  const times=[...new Set(state.result.events.map(e=>e.time))].sort((a,b)=>a-b);
  const next=dir>0?times.find(t=>t>state.tick):times.reverse().find(t=>t<state.tick);
  if(next===undefined){notify(dir>0?"No later state transitions.":"No earlier state transitions.");return;}
  stop();state.tick=next;updateFrame();
}
$("prev-event").onclick=()=>jumpTransition(-1);$("next-event").onclick=()=>jumpTransition(1);
$("show-baseline").onchange=drawChart;
$("chart").addEventListener("pointermove",e=>{
  if(!state.result)return;
  const r=e.currentTarget.getBoundingClientRect(),tick=Math.max(0,Math.min(state.result.duration,Math.round((e.clientX-r.left-34)/(r.width-39)*state.result.duration)));
  const f=state.result.frames[tick],tip=$("chart-tooltip"),key=state.chart,unit=key==="availability"?"%":key==="latency_ms"?" ms":" r/s";
  tip.textContent=tick+"s · "+fmt(f[key],key==="availability"?2:0)+unit;tip.hidden=false;tip.style.left=Math.max(5,Math.min(r.width-135,e.clientX-r.left+9))+"px";
});
$("chart").addEventListener("pointerleave",()=>$("chart-tooltip").hidden=true);
$("chart").addEventListener("keydown",e=>{
  if(!state.result||!["ArrowLeft","ArrowRight"].includes(e.key))return;
  e.preventDefault();stop();state.tick=Math.max(0,Math.min(state.result.duration,state.tick+(e.key==="ArrowLeft"?-1:1)));updateFrame();
});
let edgeFrame=0;
function animateEdges(time){
  if(state.playing&&!reduceMotion.matches&&["lab","topology"].includes(state.view)&&time-edgeFrame>32){edgeFrame=time;drawEdges();}
  requestAnimationFrame(animateEdges);
}
requestAnimationFrame(animateEdges);
// The incident composer creates real, time-bounded inputs for the Python engine.
function ensureFaults(){
  if(!state.faults&&state.topology){
    const nodes=state.topology.services;
    state.faults=[{kind:"outage",target:nodes.find(n=>n.kind==="database")?.id||nodes[0].id,start:10,end:35},{kind:"surge",target:null,start:20,end:45}];
  }
  return state.faults||[];
}
const kindName={outage:"Service outage",slowdown:"Dependency slowdown",capacity:"Replica loss",surge:"Traffic surge"};
function validateComposer(){
  const faults=ensureFaults();let error="";
  if(!faults.length)error="Add at least one fault to rehearse.";
  for(const f of faults){
    if(f.start<0||f.end>60||f.start>=f.end||!Number.isInteger(f.start)||!Number.isInteger(f.end))error="Each fault needs a valid window: 0 ≤ start < end ≤ 60.";
    if(f.kind!=="surge"&&!service(f.target))error="Choose a valid target service.";
  }
  for(let i=0;i<faults.length;i++)for(let j=i+1;j<faults.length;j++){
    const a=faults[i],b=faults[j];if(a.target===b.target&&a.start<b.end&&b.start<a.end)error="Overlapping windows on the same service are not supported.";
  }
  $("composer-error").textContent=error;$("composer-run").disabled=!!error||state.busy;
  $("fault-add").disabled=faults.length>=5;return !error;
}
function renderComposer(){
  if(!state.topology)return;
  const faults=ensureFaults();
  $("composer-traffic").value=$("traffic").value;$("composer-rps").textContent=fmt($("traffic").value)+" r/s";
  $("fault-rows").innerHTML=faults.length?faults.map((f,i)=>`
    <article class="fault-row" data-fault="${i}">
      <div class="fault-controls">
        <div><label for="kind-${i}">Fault ${i+1}</label><select id="kind-${i}" data-key="kind">${Object.entries(kindName).map(([k,n])=>`<option value="${k}" ${k===f.kind?"selected":""}>${n}</option>`).join("")}</select></div>
        <div><label for="target-${i}">Target</label><select id="target-${i}" data-key="target" ${f.kind==="surge"?"disabled":""}>${f.kind==="surge"?'<option>Entire system</option>':state.topology.services.map(n=>`<option value="${esc(n.id)}" ${n.id===f.target?"selected":""}>${esc(n.name)}</option>`).join("")}</select></div>
        <button class="icon" data-remove-fault="${i}" aria-label="Remove fault ${i+1}" title="Remove fault">×</button>
      </div>
      <div class="fault-track" data-kind="${f.kind}">
        <div class="fault-grid"></div><div class="fault-band" style="left:${f.start/60*100}%;width:${(f.end-f.start)/60*100}%"></div>
        <input type="range" min="0" max="60" step="1" value="${f.start}" data-range="start" aria-label="Fault ${i+1} start second">
        <input type="range" min="0" max="60" step="1" value="${f.end}" data-range="end" aria-label="Fault ${i+1} end second">
      </div>
      <div class="fault-times"><label>Start <input type="number" min="0" max="59" data-number="start" value="${f.start}" aria-label="Fault ${i+1} start time">s</label><label>End <input type="number" min="1" max="60" data-number="end" value="${f.end}" aria-label="Fault ${i+1} end time">s</label><span data-duration>${f.end-f.start}s window</span></div>
    </article>`).join(""):'<div class="event-empty">Add a fault to start composing your incident.</div>';
  $("fault-rows").querySelectorAll("[data-fault]").forEach(row=>{
    const i=Number(row.dataset.fault),f=faults[i];
    row.querySelectorAll("[data-key]").forEach(el=>el.onchange=()=>{
      f[el.dataset.key]=el.value;if(el.dataset.key==="kind"){f.target=f.kind==="surge"?null:service(f.target)?f.target:state.topology.entry;renderComposer();}else validateComposer();
    });
    const update=(key,newValue,origin)=>{
      const val=Math.max(0,Math.min(60,Math.round(newValue)));
      f[key]=key==="start"?Math.min(val,f.end-1):Math.max(val,f.start+1);
      row.querySelectorAll("[data-range],[data-number]").forEach(control=>{if(control!==origin||Number(control.value)!==f[control.dataset.range||control.dataset.number])control.value=f[control.dataset.range||control.dataset.number];});
      const band=row.querySelector(".fault-band");band.style.left=f.start/60*100+"%";band.style.width=(f.end-f.start)/60*100+"%";
      row.querySelector("[data-duration]").textContent=f.end-f.start+"s window";validateComposer();
    };
    row.querySelectorAll("[data-range]").forEach(el=>el.oninput=()=>update(el.dataset.range,Number(el.value),el));
    row.querySelectorAll("[data-number]").forEach(el=>el.onchange=()=>update(el.dataset.number,Number(el.value),el));
  });
  $("fault-rows").querySelectorAll("[data-remove-fault]").forEach(b=>b.onclick=()=>{faults.splice(+b.dataset.removeFault,1);renderComposer();});
  validateComposer();
}
$("composer-traffic").oninput=e=>{$("traffic").value=e.target.value;$("composer-rps").textContent=fmt(e.target.value)+" r/s";updateScenario();};
$("fault-add").onclick=()=>{const faults=ensureFaults();if(faults.length<5){const target=state.topology.services.find(n=>!faults.some(f=>f.target===n.id))?.id||state.topology.entry;faults.push({kind:"slowdown",target,start:25,end:50});renderComposer();}};
$("composer-run").onclick=()=>{if(!validateComposer())return;$("scenario").value="compound";updateScenario();switchView("lab");run();};
$("edit-incident").onclick=()=>switchView("composer");

// The compact network overview and metric tracks are computed from the current model.
function drawSparks(){
  const frames=state.result?.frames||[];
  document.querySelectorAll("[data-spark]").forEach(canvas=>{
    const c=canvasCtx(canvas);if(!c||!frames.length)return;
    const {ctx,w,h}=c,key=canvas.dataset.spark,vals=frames.map(f=>f[key]);
    const min=Math.min(...vals),max=Math.max(...vals),span=Math.max(1,max-min);
    const x=i=>3+i/Math.max(1,vals.length-1)*(w-6);
    const y=v=>h-4-(v-min)/span*(h-8)-(min===max?(h-8)/2:0);
    const col=key==="latency_ms"?colors.degraded:key==="affected"?colors.critical:key==="throughput"?token("--cyan"):colors.healthy;
    const line=end=>{ctx.beginPath();for(let i=0;i<=end;i++) i?ctx.lineTo(x(i),y(vals[i])):ctx.moveTo(x(i),y(vals[i]));ctx.stroke();};
    ctx.lineWidth=1.4;ctx.strokeStyle=col+"40";line(vals.length-1);
    const tick=Math.min(state.tick,vals.length-1);ctx.strokeStyle=col;ctx.lineWidth=1.8;line(tick);
    ctx.fillStyle=col;ctx.beginPath();ctx.arc(x(tick),y(vals[tick]),2.7,0,Math.PI*2);ctx.fill();
  });
}
function drawMinimap(){
  const c=canvasCtx($("minimap"));if(!c||!state.topology)return;
  const {ctx,w,h}=c,st=$("stage"),wrap=$("stage-scroll");
  if(!st.clientWidth||!st.clientHeight)return;
  const sx=(w-10)/st.clientWidth,sy=(h-10)/st.clientHeight;
  const point=s=>{const p=nodePosition(s);return [5+(p.left+p.w/2)*sx,5+(p.top+p.h/2)*sy];};
  ctx.lineWidth=1;ctx.strokeStyle=token("--edge");
  for(const e of state.topology.edges){const a=service(e.source),b=service(e.target);if(!a||!b)continue;const [x,y]=point(a),[xx,yy]=point(b);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.stroke();}
  for(const n of state.topology.services){const [x,y]=point(n);ctx.fillStyle=colors[metric(n.id)?.state||"healthy"];ctx.fillRect(x-3,y-2,6,4);if(n.id===state.selected){ctx.strokeStyle=token("--cyan");ctx.strokeRect(x-5,y-4,10,8);}}
  ctx.strokeStyle=token("--muted");ctx.lineWidth=1;ctx.strokeRect(5+wrap.scrollLeft*sx,5+wrap.scrollTop*sy,Math.min(w-10,wrap.clientWidth*sx),Math.min(h-10,wrap.clientHeight*sy));
}
function renderTimelineSegments(){
  const r=state.result;
  const windows=!r||r.scenario==="baseline"?[]:r.scenario==="compound"?r.faults||[]:[{kind:r.scenario,start:10,end:r.scenario==="surge"?40:35}];
  $("timeline-segments").innerHTML=windows.map(f=>`<i style="left:${100*f.start/r.duration}%;width:${100*(f.end-f.start)/r.duration}%;background:${f.kind==="surge"?token("--cyan"):f.kind==="outage"?colors.critical:colors.degraded}"></i>`).join("");
}
$("minimap").onclick=e=>{
  if(!state.topology)return;
  const r=e.currentTarget.getBoundingClientRect(),st=$("stage"),wrap=$("stage-scroll");
  const x=Math.max(0,Math.min(1,(e.clientX-r.left-5)/(r.width-10)))*st.clientWidth;
  const y=Math.max(0,Math.min(1,(e.clientY-r.top-5)/(r.height-10)))*st.clientHeight;
  if(st.clientWidth>wrap.clientWidth+2||st.clientHeight>wrap.clientHeight+2){wrap.scrollTo({left:x-wrap.clientWidth/2,top:y-wrap.clientHeight/2,behavior:reduceMotion.matches?"instant":"smooth"});}
  else {const near=state.topology.services.reduce((a,b)=>{const d=n=>{const p=nodePosition(n);return Math.hypot(p.left+p.w/2-x,p.top+p.h/2-y);};return d(a)<d(b)?a:b;});state.selected=near.id;updateFrame();}
};
$("stage-scroll").addEventListener("scroll",drawMinimap,{passive:true});
$("minimap-fit").onclick=()=>$("fit").click();

$("workspace-picker").onclick=templateDialog;
$("auto-layout").onclick=async()=>{
  if(!state.topology||state.busy)return;
  const next=clone(state.topology),layers={},incoming={};
  for(const n of next.services){layers[n.id]=0;incoming[n.id]=0;}
  for(const e of next.edges)incoming[e.target]++;
  const todo=next.services.filter(n=>incoming[n.id]===0).map(n=>n.id);
  while(todo.length){const id=todo.shift();for(const e of next.edges.filter(e=>e.source===id)){layers[e.target]=Math.max(layers[e.target],layers[id]+1);if(--incoming[e.target]===0)todo.push(e.target);}}
  const max=Math.max(1,...Object.values(layers));
  for(let l=0;l<=max;l++){const group=next.services.filter(n=>layers[n.id]===l);group.forEach((n,i)=>{n.x=.015+(l/max)*.97;n.y=group.length===1?.46:.01+i/(group.length-1)*.98;});}
  $("auto-layout").disabled=true;clearTimeout(state.saveTimer);
  try{if(await persist(next)){state.topology=next;positionNodes();drawEdges();drawMinimap();publishScene();notify("Dependency layout arranged and saved.");}}finally{$("auto-layout").disabled=false;}
};
window.addEventListener("resize",()=>{drawSparks();drawMinimap();});

function setTimelineDuration(duration){
  $("time-range").max=duration;
  document.querySelector(".timeline-markers span:last-child").textContent=duration+"s";
  document.querySelector(".clock span").textContent="/ "+timeText(duration);
  document.querySelectorAll(".chart-foot span").forEach((el,i)=>el.textContent=Math.round(duration*i/4)+"s");
}
$("history-list").onclick=e=>{
  const b=e.target.closest("[data-replay]");if(!b||b.disabled)return;
  openModal({title:"Replay this experiment?",eyebrow:"RUN HISTORY",html:'<p class="modal-copy">Restore the saved architecture and fault schedule, then inspect the original modeled run. This replaces the active workspace topology.</p>',save:"Restore and replay",action:async()=>{
    const r=await api("/api/runs/"+encodeURIComponent(b.dataset.replay)),p=r.request;
    if(!await changeTopology(p.topology,p.target||p.topology.entry))return false;
    state.lastPayload=p;state.result=r;state.tick=0;state.faults=p.duration===60&&p.scenario==="compound"?p.faults:null;
    $("scenario").value=p.scenario;if(p.target)$("target").value=p.target;
    if(p.traffic>Number($("traffic").max)){
      $("traffic").max=p.traffic;$("composer-traffic").max=p.traffic;
      document.querySelector(".range-labels span:last-child").textContent=fmt(p.traffic);
    }
    $("traffic").value=p.traffic;
    setTimelineDuration(r.duration);switchView("lab");updateScenario();updateFrame();renderAssessment();$("run-state").textContent="REPLAY";notify(p.duration!==60?"Experiment restored. New rehearsals use a 60s window.":"Experiment restored. Play or scrub the original results.");return true;
  }});
};

function publishScene(enabled=state.graph3d&&["lab","topology"].includes(state.view)){
  const node=$("scene-service");
  if(node&&service(state.selected))node.value=state.selected;
  window.dispatchEvent(new CustomEvent("systemtwin:scene",{detail:{enabled,topology:state.topology,frame:frame(),selected:state.selected,theme:document.documentElement.dataset.theme,playing:state.playing}}));
}
function toggleScene(){
  state.graph3d=!state.graph3d;
  const panel=document.querySelector(".topology-panel");
  panel.classList.toggle("scene-active",state.graph3d);
  $("twin3d").hidden=!state.graph3d;
  document.querySelector(".scene-service-control").hidden=!state.graph3d;
  $("scene-toggle").setAttribute("aria-pressed",String(state.graph3d));
  $("scene-toggle").setAttribute("aria-label",state.graph3d?"Switch to 2D network view":"Switch to 3D network view");
  $("scene-toggle").innerHTML=state.graph3d?'3D <span>↗</span> 2D':'2D <span>↗</span> 3D';
  if(state.graph3d){publishScene();}else{publishScene(false);requestAnimationFrame(()=>{sizeStage();updateFrame();});}
}
$("scene-toggle").onclick=toggleScene;
$("scene-service").onchange=e=>{state.selected=e.target.value;updateFrame();};
window.addEventListener("systemtwin:inspect",e=>{if(state.graph3d&&service(e.detail)){state.selected=e.detail;updateFrame();}});

let accountInfo=null;
function paintAccount(data){
  accountInfo=data;
  $("profile").textContent=data.username?data.username.slice(0,2).toUpperCase():"ST";
  $("profile").title=data.username?"Signed in as "+data.username:"Guest workspace";
}
async function accountDialog(){
  try{
    const data=await api("/api/account");paintAccount(data);
    if(!data.enabled){
      openModal({eyebrow:"GUEST WORKSPACE",title:"Your session",html:'<div class="modal-copy"><p>Your guest workspace is isolated with an HTTP-only browser cookie.</p><p>Persistent accounts are disabled until PostgreSQL is configured. Free hosting may discard guest data after a restart. Export your architecture and reports for backups.</p></div>',save:"Continue as guest"});return;
    }
    if(data.username){
      openModal({eyebrow:"YOUR ACCOUNT",title:"Signed in as "+data.username,html:'<p class="modal-copy">Your architecture, snapshots and run history are associated with your account. Signing out returns you to the guest workspace.</p>',save:"Sign out",action:async()=>{await api("/api/account/logout",{method:"POST"});location.reload();return true;}});return;
    }
    openModal({eyebrow:"PRIVATE WORKSPACE",title:"Sign in or create an account",html:'<div class="modal-copy"><p>Keep your workspace linked to your username. No email address is required. Password recovery is not available yet.</p></div><div class="modal-fields">'+field("username","Username","text","",'required minlength="3" maxlength="32" autocomplete="username"')+field("password","Password","password","",'required minlength="12" maxlength="128" autocomplete="current-password"')+'<div class="full"><label for="account-mode">Action</label><select id="account-mode" name="mode"><option value="login">Sign in</option><option value="register">Create account</option></select><p class="muted">Registration copies your current architecture only. Export guest snapshots or run history separately.</p></div></div>',save:"Continue",action:async form=>{
      await api("/api/account/"+(form.get("mode")==="register"?"register":"login"),{method:"POST",body:JSON.stringify({username:form.get("username"),password:form.get("password")})});location.reload();return true;
    }});
    $("account-mode").onchange=e=>{$("field-password").autocomplete=e.target.value==="register"?"new-password":"current-password";};
  }catch(e){notify(e.message,true);}
}
let traceResult=null,traceBusy=false;
async function processTrace(document,source){
  if(traceBusy)return;
  traceBusy=true;traceResult=null;$("trace-results").hidden=true;$("trace-sample").disabled=true;$("trace-file").disabled=true;
  $("trace-status").textContent="Analyzing parent-child span relationships…";
  try{
    let raw=JSON.stringify(document);if(new TextEncoder().encode(raw).length>200000)throw Error("Trace export must be below 200 KB.");
    traceResult=await api("/api/traces/import",{method:"POST",body:raw});
    const r=traceResult,t=r.topology;
    $("trace-metrics").innerHTML=[["Source",source],["Observed traces",r.trace_count],["Spans",r.span_count],["Services",t.services.length],["Links",t.edges.length]].map(([k,v])=>'<div><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></div>').join("");
    // SVG trace graph uses only validated coordinates and escaped labels.
    const points=Object.fromEntries(t.services.map(s=>[s.id,{x:100+s.x*640,y:60+s.y*210}]));
    $("trace-graph").innerHTML='<svg class="trace-map" viewBox="0 0 840 340" role="img" aria-label="Observed service dependencies"><defs><marker id="trace-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="currentColor"/></marker></defs>'+t.edges.map(e=>{
      const a=points[e.source],b=points[e.target];return '<path d="M'+(a.x+62)+' '+a.y+' C'+((a.x+b.x)/2)+' '+a.y+' '+((a.x+b.x)/2)+' '+b.y+' '+(b.x-62)+' '+b.y+'" stroke="currentColor" fill="none" stroke-width="1.6" opacity=".6" marker-end="url(#trace-arrow)"/>';
    }).join("")+t.services.map(s=>{let a=points[s.id];return '<g><rect x="'+(a.x-60)+'" y="'+(a.y-24)+'" width="120" height="48" rx="9" class="trace-node"/><text x="'+a.x+'" y="'+(a.y-3)+'" text-anchor="middle" class="trace-node-name">'+esc(s.name.length>18?s.name.slice(0,17)+"…":s.name)+'</text><text x="'+a.x+'" y="'+(a.y+13)+'" text-anchor="middle" class="trace-node-latency">'+s.latency+' ms local*</text></g>'}).join("")+'</svg>';
    $("trace-table").innerHTML='<table class="history-table"><thead><tr><th>SERVICE</th><th>SPANS</th><th>ERRORS</th><th>P50</th><th>P95</th><th>LOCAL ESTIMATE</th></tr></thead><tbody>'+r.observations.map(o=>'<tr><td>'+esc(o.service)+'</td><td>'+o.spans+'</td><td>'+o.errors+'</td><td>'+fmt(o.p50_ms,1)+' ms</td><td>'+fmt(o.p95_ms,1)+' ms</td><td>'+o.estimated_local_ms+' ms</td></tr>').join("")+'</tbody></table>';
    $("trace-assumptions").innerHTML=r.assumptions.map(a=>'<li>'+esc(a)+'</li>').join("");
    $("trace-status").textContent="Import complete. "+r.missing_parents+" parent spans were missing from the export. Review the model before applying.";
    $("trace-results").hidden=false;
  }catch(e){$("trace-status").textContent=e.message;notify(e.message,true);}
  finally{traceBusy=false;$("trace-sample").disabled=false;$("trace-file").disabled=false;}
}
$("trace-sample").onclick=async()=>{try{await processTrace(await api("/api/traces/sample"),"Synthetic sample");}catch(e){notify(e.message,true);}};
$("trace-file").onchange=async e=>{const file=e.target.files?.[0];if(!file)return;$("trace-file-label").textContent=file.name;try{if(file.size>200000)throw Error("Trace export must be below 200 KB.");await processTrace(JSON.parse(await file.text()),"Uploaded traces");}catch(e){$("trace-status").textContent=e.message;notify(e.message,true);}finally{e.target.value="";}};
const dropZone=document.querySelector(".trace-upload");
dropZone.addEventListener("dragover",ev=>{ev.preventDefault();dropZone.classList.add("drag-over");});
dropZone.addEventListener("dragleave",()=>dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop",async ev=>{ev.preventDefault();dropZone.classList.remove("drag-over");const file=ev.dataTransfer.files[0];if(!file)return;$("trace-file-label").textContent=file.name;try{if(file.size>200000)throw Error("Trace export must be below 200 KB.");await processTrace(JSON.parse(await file.text()),"Uploaded traces");}catch(e){$("trace-status").textContent=e.message;notify(e.message,true);}});
$("trace-export").onclick=()=>{if(traceResult)downloadFile("systemtwin-trace-topology.json",JSON.stringify(traceResult.topology,null,2));};
$("trace-apply").onclick=()=>{if(!traceResult)return;openModal({eyebrow:"TRACE MODEL",title:"Replace the current architecture?",html:'<p class="modal-copy">This replaces your current architecture with the imported trace model. Existing saved snapshots and run history are retained.</p>',save:"Apply imported model",action:async()=>{const t=traceResult.topology;if(await changeTopology(t,t.entry)){switchView("lab");$("scenario").value="baseline";updateScenario();await run({preview:true});return true;}return false;}});};
const investigation={data:null,key:"",selected:0,tick:0};
function renderInvestigation(){
  if(!state.topology)return;
  const p=payload(), key=JSON.stringify(p), d=investigation.key===key?investigation.data:null;
  $("investigate-context").textContent=state.topology.name+"  /  "+(state.scenarios[p.scenario]?.name||p.scenario)+"  /  "+p.traffic+" req/s";
  if(!d){
    $("investigate-readout").textContent="—";$("investigate-chart").innerHTML='<div class="event-empty">Select Run investigation to calculate this experiment.</div>';
    $("investigate-time").disabled=true;$("investigate-trials").innerHTML='<div class="event-empty">No current investigation.</div>';$("investigate-impact").innerHTML='<div class="event-empty">No current investigation.</div>';return;
  }
  const t=investigation.tick, f=d.series[t], cf=d.counterfactuals[investigation.selected];
  $("investigate-time").disabled=false;$("investigate-time").max=d.duration;$("investigate-time").value=t;
  $("investigate-readout").innerHTML='<small>T+'+t+'s · observed</small><strong>'+f.observed.toFixed(1)+'%</strong><span>Baseline '+f.baseline.toFixed(1)+'%'+(cf?' · Without fault '+cf.series[t].toFixed(1)+'%':'')+'</span>';
  const x=i=>30+i/d.duration*940,y=v=>181-v*1.57;
  const line=(arr)=>arr.map((v,i)=>(i?"L":"M")+x(i).toFixed(2)+","+y(v).toFixed(2)).join(" ");
  $("investigate-chart").innerHTML='<svg viewBox="0 0 1000 210" preserveAspectRatio="none" aria-hidden="true">'+[0,25,50,75,100].map(v=>'<path d="M30 '+y(v)+' H970" stroke="#a1b9ae33"/><text x="22" y="'+(y(v)+4)+'" fill="#aebfb6" text-anchor="end" font-size="10">'+v+'</text>').join("")+'<path d="'+line(d.series.map(f=>f.baseline))+'" stroke="#a4bfb4" fill="none" stroke-width="2" stroke-dasharray="6 4"/><path d="'+line(d.series.map(f=>f.observed))+'" stroke="#edac8f" fill="none" stroke-width="3"/>'+(cf?'<path d="'+line(cf.series)+'" stroke="#a7e1bd" fill="none" stroke-width="2.5"/>':'')+'<path d="M'+x(t)+' 18 V182" stroke="#edf8ee" stroke-width="1.5"/><circle cx="'+x(t)+'" cy="'+y(f.observed)+'" r="4" fill="#f5bd9f"/><text x="30" y="205" fill="#afc6b8" font-size="11">0s</text><text x="970" y="205" text-anchor="end" fill="#afc6b8" font-size="11">'+d.duration+'s</text></svg>';
  $("investigate-chart").setAttribute("aria-label","Request success at "+t+" seconds: observed "+f.observed+"%, baseline "+f.baseline+"%"+(cf?", counterfactual "+cf.series[t]+"%":""));
  $("investigate-trials").innerHTML=d.counterfactuals.length?d.counterfactuals.map((c,i)=>'<button type="button" class="fault-candidate '+(i===investigation.selected?'chosen':'')+'" data-trial="'+i+'" aria-pressed="'+(i===investigation.selected)+'"><div><b>'+esc(c.service_name)+' · '+esc(c.kind)+'</b><small>'+c.start+'–'+c.end+'s · '+c.fewer_failed_requests.toLocaleString()+' fewer failed requests</small></div><strong>'+(c.gain_pp>=0?'+':'')+c.gain_pp.toFixed(2)+' pp</strong></button>').join(""):'<div class="event-empty">No injected faults in a baseline rehearsal. Choose an incident in Mission control.</div>';
  $("investigate-impact").innerHTML=d.impacted_services.length?d.impacted_services.map(s=>'<div class="impact-row"><div><b>'+esc(s.name)+'</b><small>First impact T+'+s.first_impact+'s</small></div><strong>−'+s.max_loss_pp.toFixed(1)+' pp</strong><i style="width:'+Math.min(100,s.max_loss_pp)+'%"></i></div>').join(""):'<div class="event-empty">No modeled service loss versus baseline.</div>';
  $("investigate-method").textContent=d.method+" pp = percentage points. Reduced failed requests may include a reduction in offered traffic.";
}
$("investigate-run").onclick=async()=>{
  if(!state.topology)return;
  const b=$("investigate-run"),key=JSON.stringify(payload());b.disabled=true;b.textContent="Isolating faults…";
  try{const d=await api("/api/investigate",{method:"POST",body:key});Object.assign(investigation,{key,data:d,selected:0,tick:d.peak_time});renderInvestigation();notify("Counterfactual investigation complete.");}catch(e){notify(e.message,true);}finally{b.disabled=false;b.textContent="Run investigation ↗";}
};
$("investigate-time").oninput=e=>{investigation.tick=Number(e.target.value);renderInvestigation();};
$("investigate-chart").onclick=e=>{if(!investigation.data||$("investigate-time").disabled)return;const r=e.currentTarget.getBoundingClientRect();investigation.tick=Math.max(0,Math.min(investigation.data.duration,Math.round((e.clientX-r.left-r.width*.03)/(r.width*.94)*investigation.data.duration)));renderInvestigation();};
$("investigate-trials").onclick=e=>{const b=e.target.closest("[data-trial]");if(b){investigation.selected=Number(b.dataset.trial);renderInvestigation();$("investigate-trials").querySelector('[data-trial="'+investigation.selected+'"]')?.focus();}};
$("rail-toggle").onclick=()=>{const collapsed=document.querySelector(".shell").classList.toggle("rail-collapsed");$("rail-toggle").setAttribute("aria-pressed",String(collapsed));$("rail-toggle").setAttribute("aria-label",collapsed?"Expand navigation":"Collapse navigation");$("rail-toggle").title=collapsed?"Expand navigation":"Collapse navigation";requestAnimationFrame(()=>{sizeStage();if(state.result)updateFrame();});};
load();
