import { StrictMode, Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from "framer-motion";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import type { Frame, Scenario, Simulation, Topology } from "./model";
import { number, statusName } from "./model";
import "./landing.css";

gsap.registerPlugin(ScrollTrigger);
const Scene = lazy(()=>import("./TwinScene").then(m=>({default:m.TwinScene})));
const scenarios: {id:Scenario;label:string;hint:string}[]=[
 {id:"baseline",label:"Stable system",hint:"Normal load, no injected failure"},
 {id:"outage",label:"Database outage",hint:"PostgreSQL offline · 10–35s"},
 {id:"surge",label:"Traffic spike",hint:"3× traffic · 10–40s"}
];
const chapters=[
 {label:"Map the system",heading:"Make dependencies visible.",description:"Model a service architecture, set replicas and capacity, and inspect the connections that carry traffic between components.",link:"/workspace?view=topology",action:"Open architecture",index:"01",kind:"map"},
 {label:"Rehearse the unknown",heading:"Break it before it breaks.",description:"Build overlapping fault windows, play the incident forward, and follow the ripple through your dependency graph.",link:"/workspace?view=composer",action:"Compose an incident",index:"02",kind:"rehearse"},
 {label:"Choose the response",heading:"Trade uncertainty for evidence.",description:"Compare counterfactual configurations and failure impact. Export an evidence report, or replay the exact model later.",link:"/workspace?view=studio",action:"Compare strategies",index:"03",kind:"decide"}
];
function Brand(){return <a className="brand" href="/" aria-label="SystemTwin home"><span className="brand-mark" aria-hidden="true"><i/><i/></span><span>systemtwin<span className="brand-dot">.</span></span></a>}
function Arrow({diagonal=false}:{diagonal?:boolean}){return <span className="arrow" aria-hidden="true">{diagonal?"↗":"→"}</span>}
function Pill({children,href,secondary=false}:{children:React.ReactNode;href:string;secondary?:boolean}){return <motion.a href={href} className={"cta magnetic"+(secondary?" secondary-cta":"")} whileTap={{scale:.98}} data-magnetic><span className="magnetic-content">{children}<Arrow diagonal={!secondary}/></span></motion.a>}
function useVisible<T extends HTMLElement>(){
 const ref=useRef<T>(null),[visible,setVisible]=useState(true);
 useEffect(()=>{if(!ref.current)return;const o=new IntersectionObserver(([e])=>setVisible(e.isIntersecting),{rootMargin:"100px"});o.observe(ref.current);return()=>o.disconnect()},[]);
 return {ref,visible};
}
function useMotionSystem(reduced:boolean){
 useEffect(()=>{
  if(reduced)return;
  const lenis=new Lenis({duration:1.2,anchors:true,smoothWheel:true,autoRaf:false});
  const tick=(time:number)=>lenis.raf(time*1000);
  lenis.on("scroll",ScrollTrigger.update);gsap.ticker.add(tick);gsap.ticker.lagSmoothing(0);
  const ctx=gsap.context(()=>{
    gsap.fromTo(".hero-title .line-inside",{yPercent:110,opacity:.2},{yPercent:0,opacity:1,duration:1.13,ease:"power4.out",stagger:.13,clearProps:"transform,opacity"});
    gsap.fromTo(".hero-enter",{y:22,opacity:0},{y:0,opacity:1,duration:.85,stagger:.09,delay:.28,ease:"power3.out",clearProps:"transform,opacity"});
    gsap.fromTo(".hero-scene",{opacity:0,scale:.98},{opacity:1,scale:1,duration:1.3,delay:.12,ease:"power2.out",clearProps:"transform,opacity"});
    gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach(el=>gsap.fromTo(el,{y:28,opacity:.2},{y:0,opacity:1,duration:.85,ease:"power3.out",scrollTrigger:{trigger:el,start:"top 92%",once:true},clearProps:"transform,opacity"}));
    gsap.to(".hero-halo",{y:70,scale:1.1,scrollTrigger:{trigger:".hero",start:"top top",end:"bottom top",scrub:.7}});
    gsap.to(".scroll-progress",{scaleX:1,ease:"none",scrollTrigger:{start:0,end:"max",scrub:.1}});
  });
  const cursor=document.querySelector<HTMLElement>(".cursor-aura");
  const pointer=matchMedia("(pointer:fine)").matches;
  const move=cursor&&pointer?((e:PointerEvent)=>{
   gsap.to(cursor,{x:e.clientX,y:e.clientY,duration:.22,ease:"power3.out",overwrite:true});
   cursor.classList.toggle("interactive",!!(e.target as Element)?.closest?.("a,button,[data-orbit]"));cursor.classList.add("visible");
  }):null;
  if(move)window.addEventListener("pointermove",move,{passive:true});
  const leave=()=>cursor?.classList.remove("visible");document.addEventListener("pointerleave",leave);
  const cleanups:(()=>void)[]=[];
  const stage=document.querySelector<HTMLElement>(".scene-frame");
  if(stage&&pointer){const spotlight=(e:PointerEvent)=>{const b=stage.getBoundingClientRect();stage.style.setProperty("--light-x",100*(e.clientX-b.left)/b.width+"%");stage.style.setProperty("--light-y",100*(e.clientY-b.top)/b.height+"%")};stage.addEventListener("pointermove",spotlight,{passive:true});cleanups.push(()=>stage.removeEventListener("pointermove",spotlight));}
  if(pointer)document.querySelectorAll<HTMLElement>("[data-magnetic]").forEach(el=>{
   const target=el.querySelector<HTMLElement>(".magnetic-content");if(!target)return;
   const p=(event:PointerEvent)=>{const b=el.getBoundingClientRect();gsap.to(target,{x:(event.clientX-b.left-b.width/2)*.13,y:(event.clientY-b.top-b.height/2)*.23,duration:.3,ease:"power2.out",overwrite:true})};
   const reset=()=>gsap.to(target,{x:0,y:0,duration:.55,ease:"elastic.out(1,.7)",overwrite:true});
   el.addEventListener("pointermove",p);el.addEventListener("pointerleave",reset);cleanups.push(()=>{el.removeEventListener("pointermove",p);el.removeEventListener("pointerleave",reset)});
  });
  return()=>{ctx.revert();gsap.ticker.remove(tick);lenis.destroy();if(move)window.removeEventListener("pointermove",move);document.removeEventListener("pointerleave",leave);cleanups.forEach(f=>f())};
 },[reduced]);
}
function Chart({result,tick,onTick}:{result:Simulation|null;tick:number;onTick:(t:number)=>void}){
 const ref=useRef<HTMLCanvasElement>(null);
 const draw=useCallback(()=>{
  const canvas=ref.current;if(!canvas)return;
  const r=canvas.getBoundingClientRect(),w=r.width,h=r.height,ratio=Math.min(devicePixelRatio||1,2);if(w<1||h<1)return;canvas.width=w*ratio;canvas.height=h*ratio;const c=canvas.getContext("2d")!;c.scale(ratio,ratio);
  const l=31,t=12,b=h-24,px=(i:number)=>l+i/Math.max(1,(result?.duration||60))*(w-l-9),py=(v:number)=>b-v/100*(b-t);
  c.font="10px DMMono, monospace";c.textAlign="right";c.textBaseline="middle";
  [0,25,50,75,100].forEach(v=>{c.strokeStyle="#dce1e9";c.beginPath();c.moveTo(l,py(v));c.lineTo(w-9,py(v));c.stroke();c.fillStyle="#6b7584";c.fillText(v+"",l-6,py(v));});
  if(!result)return;
  if(result.scenario!=="baseline"){c.fillStyle="#d0786414";c.fillRect(px(10),t,px(result.scenario==="outage"?35:40)-px(10),b-t);}
  const frames=result.frames,gradient=c.createLinearGradient(0,t,0,b);gradient.addColorStop(0,"#287d6942");gradient.addColorStop(1,"#287d6900");
  c.beginPath();c.moveTo(px(0),b);frames.forEach((f,i)=>c.lineTo(px(i),py(f.availability)));c.lineTo(px(frames.length-1),b);c.closePath();c.fillStyle=gradient;c.fill();
  c.beginPath();frames.forEach((f,i)=>i?c.lineTo(px(i),py(f.availability)):c.moveTo(px(i),py(f.availability)));c.lineWidth=2.3;c.strokeStyle="#187366";c.stroke();
  if(result.baseline_series?.length){c.strokeStyle="#738681";c.lineWidth=1.5;c.setLineDash([4,4]);c.beginPath();result.baseline_series.forEach((f,i)=>i?c.lineTo(px(i),py(f.availability)):c.moveTo(px(i),py(f.availability)));c.stroke();c.setLineDash([]);}
  c.strokeStyle="#9aa7b9";c.setLineDash([5,4]);c.beginPath();c.moveTo(px(tick),t);c.lineTo(px(tick),b);c.stroke();c.setLineDash([]);const current=frames[tick];if(current){c.fillStyle="#187366";c.beginPath();c.arc(px(tick),py(current.availability),4.5,0,Math.PI*2);c.fill();c.strokeStyle="#fff";c.lineWidth=1.6;c.stroke();}
  c.textAlign="center";c.fillStyle="#697587";[0,15,30,45,60].forEach(i=>c.fillText(i+"s",px(i),h-8));
 },[result,tick]);
 useEffect(()=>{draw();const observer=new ResizeObserver(draw);if(ref.current)observer.observe(ref.current);return()=>observer.disconnect()},[draw]);
 return <canvas ref={ref} className="story-chart" role="img" aria-label="Modeled successful request percentage by second; adjust the timeline to inspect the values" onClick={e=>{const r=e.currentTarget.getBoundingClientRect();onTick(Math.max(0,Math.min(60,Math.round((e.clientX-r.left-31)/(r.width-40)*60))))}}/>;
}
function Metric({label,value,unit,dark=false}:{label:string;value:string;unit?:string;dark?:boolean}){return <div className={"metric"+(dark?" dark-metric":"")}><span>{label}</span><motion.div key={value} initial={{opacity:.55,y:2}} animate={{opacity:1,y:0}} transition={{duration:.18}}><strong>{value}</strong>{unit&&<small>{unit}</small>}</motion.div></div>}
function ServiceSelectors({topology,frame,selected,setSelected}:{topology:Topology|null;frame:Frame|null;selected:string;setSelected:(id:string)=>void}){
 return <div className="service-selector" aria-label="Inspect service">{topology?.services.map(s=><button key={s.id} type="button" aria-pressed={selected===s.id} onClick={()=>setSelected(s.id)} className={selected===s.id?"selected":""}><i className={"status-pin "+(frame?.nodes[s.id]?.state||"healthy")}/>{s.name}</button>)}</div>
}
function WorkflowVisual({chapter,topology,result,frame,tick,onTick}:{chapter:number;topology:Topology|null;result:Simulation|null;frame:Frame|null;tick:number;onTick:(t:number)=>void}){
 if(chapter===0)return <div className="visual-map"><div className="visual-header"><span>Architecture</span><span className="visual-tag">{topology?.services.length||"—"} services</span></div><div className="mini-system">{topology?.services.map(s=><div className="mini-service" key={s.id}><span className="mini-icon">{s.kind==="database"?"DB":s.kind==="gateway"?"GW":s.kind.slice(0,2).toUpperCase()}</span><div><strong>{s.name}</strong><small>{s.replicas} replicas · {s.kind}</small></div><span className="subtle-dot"/></div>)}</div></div>;
 if(chapter===1)return <div className="visual-signal"><div className="visual-header"><span>Request success</span><span className="visual-tag">T+{tick}s</span></div><Metric label="At selected second" value={number(frame?.availability,1)} unit="%"/><Chart result={result} tick={tick} onTick={onTick}/><input type="range" min={0} max={60} value={tick} onChange={e=>onTick(+e.target.value)} aria-label="Experiment timeline"/><div className="visual-note">Scrub the timeline to see the modeled incident unfold.</div></div>;
 return <div className="visual-report"><div className="visual-header"><span>Impact report</span><span className="visual-tag">Model result</span></div><div className="report-hero"><small>Overall success</small><strong>{number(result?.summary.availability,1)}<small>%</small></strong></div><div className="report-grid"><Metric label="Worst success" value={number(result?.summary.worst_availability,1)} unit="%"/><Metric label="Affected services" value={number(result?.summary.affected_services)}/><Metric label="Peak latency" value={number(result?.summary.peak_latency_ms)} unit="ms"/><Metric label="Failed requests" value={number(result?.summary.failed_requests)}/></div><a href="/workspace?view=lab" className="text-link">Open complete model report <Arrow/></a></div>;
}
function App(){
 const reduced=!!useReducedMotion();
 useMotionSystem(reduced);
 const [topology,setTopology]=useState<Topology|null>(null),[result,setResult]=useState<Simulation|null>(null),[scenario,setScenario]=useState<Scenario>("outage"),[selected,setSelected]=useState("db"),[tick,setTick]=useState(20),[playing,setPlaying]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0),[chapter,setChapter]=useState(0);
 const cache=useRef(new Map<Scenario,Simulation>());
 const hero=useVisible<HTMLDivElement>();
 useEffect(()=>{const controller=new AbortController();fetch("/api/template",{signal:controller.signal}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(t=>{setTopology(t);setError("")}).catch(e=>{if(e.name!=="AbortError"){setError("The model service is unavailable. Try again or open the workspace.");setBusy(false)}});return()=>controller.abort()},[retry]);
 useEffect(()=>{
  if(!topology)return;
  const saved=cache.current.get(scenario);setPlaying(false);setTick(scenario==="baseline"?0:20);
  if(saved){setResult(saved);setBusy(false);setError("");return}
  setResult(null);setBusy(true);setError("");
  const controller=new AbortController();
  fetch("/api/simulate?record=false",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({topology,scenario,target:scenario==="outage"?topology.services.find(s=>s.kind==="database")?.id||topology.entry:null,traffic:220,duration:60,faults:[]}),signal:controller.signal})
   .then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{cache.current.set(scenario,data);setResult(data);setBusy(false)}).catch(e=>{if(e.name!=="AbortError"){setError("Could not calculate this rehearsal. Try again.");setBusy(false)}});
  return()=>controller.abort()
 },[scenario,topology,retry]);
 useEffect(()=>{if(!playing||!result)return;const timer=window.setInterval(()=>setTick(t=>t>=60?0:t+1),320);return()=>clearInterval(timer)},[playing,result]);
 useEffect(()=>{if(!hero.visible)setPlaying(false)},[hero.visible]);
 const frame=result?.frames[tick]||null;
 const current=topology?.services.find(s=>s.id===selected),metrics=frame?.nodes[selected];
 const changeTick=(t:number)=>{setPlaying(false);setTick(t)};
 const choose=(s:Scenario)=>{if(s!==scenario){setScenario(s);setPlaying(false);}};
 const toggle=()=>{if(!result)return;if(tick===60)setTick(0);setPlaying(!playing)};
 const chapterData=chapters[chapter];
 return <>
  <a href="#main" className="skip-link">Skip to content</a>
  <div className="scroll-progress" aria-hidden="true"/>
  <div className="cursor-aura" aria-hidden="true"/>
  <header className="site-header"><div className="nav-wrap"><Brand/><nav aria-label="Product navigation"><a href="#experience">The atlas</a><a href="#workflow">How it works</a><a href="/workspace?view=investigate">Investigation</a><a href="/docs">API</a></nav><a href="/workspace" className="nav-launch">Open workspace <Arrow diagonal/></a></div></header>
  <main id="main">
   <section className="hero" id="experience">
    <div className="hero-halo" aria-hidden="true"/>
    <div className="intro-line hero-enter"><span className="signal-dot"/> SYSTEM RESILIENCE, REIMAGINED <span className="intro-rule"/><span>INTERACTIVE DEMO</span></div>
    <div className="hero-intro"><h1 className="hero-title"><span className="line"><span className="line-inside">The future is</span></span><span className="line"><span className="line-inside accent-text">testable.</span></span></h1><div className="hero-description hero-enter"><p>Meet the digital twin for infrastructure. Rehearse the failure, explore the fallout, and build for what comes next.</p><Pill href="/workspace">Enter the simulation lab</Pill></div></div>
    <div className="hero-scene" ref={hero.ref}>
      <div className="scene-frame" data-orbit>
       <div className="scene-top"><div><div className="scene-overline"><span className={"signal-dot"+(busy?" pulse":"")}/> {busy?"Calculating":error?"Model unavailable":"Model connected"}</div><h2>{topology?.name||"Virtual infrastructure"}</h2><small>VIRTUAL SYSTEM ATLAS</small></div><span className="scene-index">SIMULATION MODE<br/><b>3D / {topology?.services.length||"—"} SERVICES</b></span></div>
       <div className="atlas-reticle" aria-hidden="true"><span/><span/></div>
       <div className="scene-canvas"><Suspense fallback={<div className="scene-fallback"><div className="scene-loader"/><span>Preparing virtual system</span></div>}><Scene topology={topology} frame={frame} selected={selected} onSelect={setSelected} reduced={reduced} active={hero.visible}/></Suspense></div>
       <div className="atlas-metrics"><span className="atlas-label">REQUEST SUCCESS</span><motion.div key={frame?.availability} className="atlas-value" initial={{opacity:.6,y:4}} animate={{opacity:1,y:0}}>{number(frame?.availability,1)}<small>%</small></motion.div><div className="atlas-bar"><span style={{width:(frame?.availability||0)+"%"}}/></div><span className="atlas-label">BASELINE {number(result?.baseline_series?.[tick]?.availability,1)}%</span><div className="atlas-divider"/><Metric dark label="Latency" value={number(frame?.latency_ms)} unit="ms"/><Metric dark label="Throughput" value={number(frame?.throughput)} unit="r/s"/><Metric dark label="Affected" value={number(frame?.affected)} unit="services"/></div>
       <div className="scene-info">
        <AnimatePresence mode="wait" initial={false}><motion.div key={selected} initial={reduced?false:{opacity:0,y:5}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-4}} transition={{duration:.17}} className="node-insight"><span className={"status-pin "+(metrics?.state||"healthy")}/><div><b>{current?.name||"Select a service"}</b><span>{metrics?statusName(metrics.state)+" · "+number(metrics.rps)+" req/s":current?.kind||"Service inspector"}</span></div><strong>{metrics?metrics.replicas+" / "+current?.replicas+" replicas":""}</strong></motion.div></AnimatePresence>
        <span className="orbit-hint">↔ Drag to orbit · Click a node</span>
       </div>
      </div>
      <div className="scene-controls"><div className="scenario-row"><div className="scenario-tabs" role="group" aria-label="Demo scenario">{scenarios.map((s,i)=><button key={s.id} onClick={()=>choose(s.id)} aria-pressed={scenario===s.id} className={scenario===s.id?"active":""}><span className="scenario-symbol">{["◎","⊘","↗"][i]}</span>{s.label}{scenario===s.id&&<motion.span className="tab-indicator" layoutId="scenario-indicator" transition={reduced?{duration:0}:{type:"spring",stiffness:400,damping:32}}/>}</button>)}</div><span className="scenario-hint">{scenarios.find(s=>s.id===scenario)?.hint}</span></div>
      <div className="play-row"><button type="button" className="play-button" aria-label={playing?"Pause simulation":"Play simulation"} disabled={busy||!result} onClick={toggle}>{playing?"Ⅱ":"▶"}</button><div className="timeline-group"><div className="range-track"><div className="fault-window" style={scenario==="baseline"?{display:"none"}:{left:"16.667%",width:scenario==="outage"?"41.667%":"50%"}}/><input type="range" min={0} max={60} value={tick} onChange={e=>changeTick(+e.target.value)} aria-label="Demo timeline" disabled={!result}/></div><div className="timeline-marks"><span>START</span><span>15s</span><span>30s</span><span>45s</span><span>END</span></div></div><span className="timecode">T+{String(tick).padStart(2,"0")}s <small>/ 60s</small></span></div></div>
      {error&&<div className="error-banner" role="status"><span>{error}</span><button onClick={()=>{cache.current.clear();setRetry(r=>r+1)}}>Retry</button></div>}
    </div>
    <div className="service-panel"><span>Inspect a service</span><ServiceSelectors topology={topology} frame={frame} selected={selected} setSelected={setSelected}/></div>
    <div className="hero-foot"><span>Backend-computed demonstration. Not production telemetry.</span><a href="#workflow">Explore the method <span>↓</span></a></div>
   </section>
   <section className="rewind-section" data-reveal><div className="rewind-copy"><span className="section-tag"><span/> REHEARSE / REPLAY / LEARN</span><h2>What changed?<br/><em>Rewind the system.</em></h2><p>Compare the selected incident to the same system without a fault. Move through the timeline to see the modeled impact and recovery.</p><a className="text-link" href="/workspace?view=investigate">Investigate the cause <Arrow diagonal/></a></div><div className="rewind-visual"><div className="rewind-top"><div><span>REQUEST SUCCESS</span><strong>{number(frame?.availability,1)}<small>%</small></strong></div><div><span>BASELINE</span><strong>{number(result?.baseline_series?.[tick]?.availability,1)}<small>%</small></strong></div></div><Chart result={result} tick={tick} onTick={changeTick}/><input type="range" min={0} max={60} value={tick} onChange={e=>changeTick(+e.target.value)} aria-label="Rewind incident timeline" disabled={!result}/><div className="rewind-meta"><span><i/> Incident <i/> Baseline</span><span>T+{tick}s / 60s</span></div></div></section>
   <section className="editorial" id="workflow">
    <div className="section-intro" data-reveal><div className="section-tag"><span/> THE REHEARSAL WORKFLOW</div><h2>Complex systems.<br/><em>Clearer decisions.</em></h2><p>Move from a dependency map to a repeatable experiment and actionable evidence. Every step is connected to the same deterministic model.</p></div>
    <div className="story-grid">
     <div className="chapter-rail" aria-label="Choose a workflow stage">
      {chapters.map((c,i)=><button key={c.kind} className={"chapter"+(chapter===i?" current":"")} aria-pressed={chapter===i} onClick={()=>setChapter(i)}><span className="chapter-num">{c.index}</span><span className="chapter-text"><strong>{c.label}</strong><small>{i===0?"Understand the architecture":i===1?"Explore the impact":"Evaluate the trade-offs"}</small></span><Arrow/></button>)}
      <div className="chapter-detail"><AnimatePresence mode="wait" initial={false}><motion.div key={chapter} initial={reduced?false:{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}} transition={{duration:.23}}><h3>{chapterData.heading}</h3><p>{chapterData.description}</p><a href={chapterData.link} className="text-link">{chapterData.action} <Arrow diagonal/></a></motion.div></AnimatePresence></div>
     </div>
     <div className="story-visual" data-reveal><AnimatePresence mode="wait" initial={false}><motion.div key={chapter} className="visual-window" initial={reduced?false:{opacity:0,scale:.98,y:9}} animate={{opacity:1,scale:1,y:0}} exit={{opacity:0,scale:.99}} transition={{duration:.25}}><WorkflowVisual chapter={chapter} topology={topology} result={result} frame={frame} tick={tick} onTick={changeTick}/></motion.div></AnimatePresence><div className="visual-caption"><span>SystemTwin / {chapterData.kind}</span><span>01—03 · Experiment lifecycle</span></div></div>
    </div>
   </section>
   <section className="deep-section"><div data-reveal className="deep-copy"><span className="section-tag"><span/> BUILT FOR ENGINEERS</span><h2>Explore safely.<br/>Build confidently.</h2><p>The full workspace includes editable architecture graphs, OpenTelemetry trace imports, scheduled incidents, dependency risk scans, capacity comparisons and PDF evidence reports.</p><Pill href="/workspace">Launch SystemTwin</Pill></div><div className="deep-links" data-reveal><a href="/workspace?view=traces"><span>Trace intelligence</span><small>Turn observed spans into a service graph</small><Arrow diagonal/></a><a href="/workspace?view=investigate"><span>Incident investigation</span><small>Re-run without each fault to isolate impact</small><Arrow diagonal/></a><a href="/workspace?view=risk"><span>Risk atlas</span><small>Find high-impact dependencies</small><Arrow diagonal/></a><a href="/workspace?view=projects"><span>Project archive</span><small>Save and restore architectures</small><Arrow diagonal/></a><a href="/docs"><span>Developer API</span><small>Inspect the FastAPI endpoints</small><Arrow diagonal/></a><a href="https://github.com/Muskan136/systemtwin"><span>Open-source project</span><small>Source code, setup and documentation</small><Arrow diagonal/></a></div></section>
  </main>
  <footer className="site-footer"><Brand/><p>SystemTwin · Simulated infrastructure. No production systems are affected.</p><a href="/workspace">Workspace <Arrow diagonal/></a></footer>
 </>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><MotionConfig reducedMotion="user"><App/></MotionConfig></StrictMode>);
