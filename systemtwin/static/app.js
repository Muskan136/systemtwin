"use strict";
const $ = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (v,d=0) => Number(v).toLocaleString("en-US",{maximumFractionDigits:d,minimumFractionDigits:d});
const types = {gateway:"GW",service:"SV",cache:"RC",database:"DB",queue:"EQ",worker:"WK",external:"EX"};
const colors = {healthy:"#46d9b1",degraded:"#fbbf69",critical:"#f97082",offline:"#ac8cab"};
const state = {topology:null, scenarios:{}, runs:[], result:null, tick:0, selected:"db", playing:false,
  timer:null, speed:1, zoom:1, chart:"availability", view:"lab", busy:false, saveTimer:null};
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
    state.selected=service("db")?"db":state.topology.entry;
    refreshTopology();
    $("target").value=state.selected;
    updateScenario(); renderHistory();
    await run({preview:true});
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
  state.topology=next;state.selected=selected;state.result=null;state.tick=0;state.comparison=null;
  refreshTopology();updateFrame();updateScenario();renderAssessment();$("run-state").textContent="READY";
  notify("Topology saved. Run a rehearsal to compute new metrics.");
  return true;
}
function refreshTopology() {
  const tpl=state.topology;if(!tpl)return;
  $("workspace-name").textContent=tpl.name;
  $("graph-count").textContent=`${tpl.services.length} services · ${tpl.edges.length} links`;
  $("service-total").textContent=`of ${tpl.services.length} components`;
  let target=$("target").value;
  $("target").innerHTML=tpl.services.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  $("target").value=service(target)?target:(service(state.selected)?state.selected:tpl.entry);
  if(!service(state.selected))state.selected=tpl.entry;
  sizeStage();
  makeNodes();
  drawEdges();
  updateInspector();
}
function sizeStage() {
  const wrap=$("stage-scroll"), stage=$("stage");
  const minW=innerWidth<=560?650:610, baseW=Math.max(wrap.clientWidth,minW);
  stage.style.width=Math.round(baseW*state.zoom)+"px";
  stage.style.height=Math.round(wrap.clientHeight*state.zoom)+"px";
  positionNodes();drawEdges();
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
    el.addEventListener("click",()=>{state.selected=s.id;updateNodeStates();updateInspector();drawEdges();});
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
        positionNodes();drawEdges();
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
  const c=canvasCtx($("edges-canvas"));if(!c)return;const {ctx}=c;
  for(const edge of state.topology.edges) {
    const s=service(edge.source),t=service(edge.target);if(!s||!t)continue;
    const a=nodePosition(s),b=nodePosition(t),dir=b.left>=a.left?1:-1;
    const x1=a.left+(dir===1?a.w:0),y1=a.top+a.h/2,x2=b.left+(dir===1?0:b.w),y2=b.top+b.h/2;
    const gap=Math.max(18,Math.abs(x2-x1)*.45),cx1=x1+dir*gap,cx2=x2-dir*gap;
    const ns=metric(s.id),nt=metric(t.id),impacted=nt&&nt.state!=="healthy";
    const col=impacted?colors[nt.state]:(ns&&ns.state==="healthy"?colors.healthy:"#57728b");
    ctx.strokeStyle=col+"85";ctx.lineWidth=1.7;ctx.setLineDash(impacted?[5,4]:[]);
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.bezierCurveTo(cx1,y1,cx2,y2,x2,y2);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle=col;ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-dir*7,y2-3.5);ctx.lineTo(x2-dir*7,y2+3.5);ctx.closePath();ctx.fill();
    if(ns&&ns.rps>0){
      const tt=((state.tick*.082+(edge.source.length+edge.target.length)*.039)%1);
      const xp=bezier(x1,cx1,cx2,x2,tt),yp=bezier(y1,y1,y2,y2,tt);
      ctx.beginPath();ctx.fillStyle=col;ctx.arc(xp,yp,3,0,Math.PI*2);ctx.fill();
    }
  }
}
function updateScenario() {
  const sc=$("scenario").value, info=state.scenarios[sc];
  $("scenario-hint").textContent=info?.detail||"";
  $("target").disabled=!(info?.fault);
  const active=state.result?.scenario;
  $("event-window").textContent=!active?"No rehearsal yet":active==="baseline"?"No injected fault":active==="surge"?"Surge window 10–40s":"Fault window 10–35s";
  $("traffic-value").textContent=$("traffic").value;
  document.querySelectorAll("[data-preset]").forEach(b=>b.classList.toggle("chosen",b.dataset.preset===sc));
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
  updateNodeStates();updateInspector();drawEdges();drawChart();renderEvents();filterServices();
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
  let top=m==="availability"?100:Math.max(m==="latency_ms"?100:50, Math.ceil(Math.max(0,...values)/50)*50);
  const px=i=>padL+i/Math.max(1,data.length-1)*plotW;
  const py=v=>padT+plotH-(v/top)*plotH;
  ctx.font="9px ui-monospace,monospace";ctx.textAlign="right";
  for(let i=0;i<=4;i++){let v=top*i/4,y=py(v);ctx.strokeStyle="#29394c";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(w-padR,y);ctx.stroke();ctx.fillStyle="#8292a8";ctx.fillText(fmt(v)+(m==="availability"?"%":""),padL-6,y+3);}
  if(!data.length){$("chart-label").textContent="No rehearsal yet";$("chart-active").textContent="Run a simulation to view metrics";return;}
  const sc=state.result.scenario;
  if(sc!=="baseline"){let end=sc==="surge"?40:35;ctx.fillStyle="#fbbf6912";ctx.fillRect(px(10),padT,px(end)-px(10),plotH);ctx.strokeStyle="#fbbf6944";ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(px(10),padT);ctx.lineTo(px(10),h-padB);ctx.stroke();ctx.setLineDash([]);}
  const col=m==="latency_ms"?colors.degraded:m==="throughput"?"#51bcf5":colors.healthy;
  const grad=ctx.createLinearGradient(0,padT,0,h);grad.addColorStop(0,col+"35");grad.addColorStop(1,col+"03");
  ctx.beginPath();ctx.moveTo(px(0),h-padB);values.forEach((v,i)=>ctx.lineTo(px(i),py(v)));ctx.lineTo(px(values.length-1),h-padB);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
  ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(px(i),py(v)):ctx.moveTo(px(i),py(v)));ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke();
  let cursor=px(state.tick);ctx.strokeStyle="#c7d8ee88";ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(cursor,padT);ctx.lineTo(cursor,h-padB);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=col;ctx.beginPath();ctx.arc(cursor,py(values[state.tick]||0),3.5,0,Math.PI*2);ctx.fill();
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
    state.result=await api("/api/simulate"+(preview?"?record=false":""),{method:"POST",body:JSON.stringify({topology:state.topology,scenario:sc,target:state.scenarios[sc]?.fault?$("target").value:null,traffic:Number($("traffic").value),duration:60})});
    state.tick=preview&&sc!=="baseline"?20:0;
    $("time-range").max=state.result.duration;
    if(!preview)state.runs.unshift({id:state.result.id,created:state.result.created,scenario:sc,target:state.result.target,traffic:state.result.traffic,summary:state.result.summary});
    state.runs=state.runs.slice(0,15);renderHistory();updateFrame();renderAssessment();updateScenario();
    if(preview){$("run-state").textContent="PAUSED";} else {start();notify("Rehearsal started. Scrub the timeline to inspect any second.");}
  }catch(e){notify(e.message,true);$("run-state").textContent="ERROR";}
  finally{state.busy=false;$("run-main").disabled=false;$("run-side").disabled=false;}
}
function renderHistory() {
  $("history-count").textContent=state.runs.length;
  let rows=state.runs.filter(r=>scenarioName(r.scenario).toLowerCase().includes($("history-search").value.toLowerCase())).map(r=>`<tr><td>${esc(new Date(r.created*1000).toLocaleString())}</td><td>${esc(scenarioName(r.scenario))}</td><td>${fmt(r.traffic)} r/s</td><td class="${r.summary.availability>=99?"good":"bad"}">${fmt(r.summary.availability,2)}%</td><td>${fmt(r.summary.peak_latency_ms)} ms</td><td>${r.summary.affected_services}</td><td>${fmt(r.summary.failed_requests)}</td></tr>`).join("");
  $("history-list").innerHTML=rows?`<table class="history-table"><thead><tr><th>TIME</th><th>SCENARIO</th><th>BASE TRAFFIC</th><th>SUCCESS</th><th>PEAK LATENCY</th><th>AFFECTED</th><th>FAILED REQUESTS</th></tr></thead><tbody>${rows}</tbody></table>`:'<div class="event-empty">No saved rehearsals. Run your first experiment.</div>';
}
function switchView(view) {
  state.view=view;document.querySelectorAll("[data-view]").forEach(x=>x.classList.toggle("active",x.dataset.view===view));
  $("sidebar").classList.remove("open");
  $("lab-page").classList.toggle("hidden",!["lab","topology"].includes(view));$("history-page").classList.toggle("hidden",view!=="history");$("studio-page").classList.toggle("hidden",view!=="studio");
  if(view==="studio"){stop();$("crumb").textContent="What-if studio";renderCompare();return;}
  if(view==="history"){stop();$("crumb").textContent="Run history";renderHistory();return;}
  $("crumb").textContent=view==="topology"?"Topology editor":"Simulation lab";
  $("page-title").textContent=view==="topology"?"Design your infrastructure.":"Your system, under pressure.";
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
$("guide-button").onclick=guide;$("profile").onclick=()=>openModal({eyebrow:"SESSION",title:"Your simulation workspace",html:'<div class="modal-copy">A private anonymous session is stored in an HTTP-only cookie. Your graph and recent run summaries are saved by the backend. This demo is not an enterprise account system.</div>',save:"Close"});
$("mobile-toggle").onclick=()=>$("sidebar").classList.toggle("open");
document.querySelectorAll("[data-view]").forEach(el=>el.onclick=()=>switchView(el.dataset.view));
$("clear-history").onclick=()=>openModal({title:"Clear run history?",html:'<div class="modal-copy">This removes the saved run summaries for your current session.</div>',save:"Clear history",action:async()=>{await api("/api/runs",{method:"DELETE"});state.runs=[];renderHistory();notify("Run history cleared.");return true;}});
$("download").onclick=()=>{if(!state.result){notify("Run a simulation to export a report.",true);return;}let report={product:"SystemTwin",model:"deterministic-v1",notice:"Simulated results, not production telemetry.",topology:state.topology,run:state.result};let url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));let a=document.createElement("a");a.href=url;a.download="systemtwin-rehearsal-"+state.result.id+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);};
document.addEventListener("keydown", e=>{if(e.code==="Space"&&!$("modal").open&&["lab","topology"].includes(state.view)&&!["INPUT","SELECT","TEXTAREA","BUTTON"].includes(document.activeElement?.tagName)){e.preventDefault();togglePlay();}});
new ResizeObserver(()=>{sizeStage();drawChart();}).observe($("stage-scroll"));
new ResizeObserver(drawChart).observe($("chart"));
// Interactive studio and keyboard-driven workspace tools.
function payload(){const sc=$("scenario").value;return {topology:clone(state.topology),scenario:sc,target:state.scenarios[sc]?.fault?$("target").value:null,traffic:Number($("traffic").value),duration:60};}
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
load();
