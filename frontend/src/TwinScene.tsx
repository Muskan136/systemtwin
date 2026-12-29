import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SoftwareScene } from "./SoftwareScene";
import type { Frame, Service, Topology } from "./model";
const palette={healthy:"#9cbfe9",degraded:"#e9b779",critical:"#e27f70",offline:"#bd657d"};
const kindColors:Record<string,string>={gateway:"#b1d4ff",service:"#b6c8e5",database:"#dbd8ca",cache:"#aacbbc",queue:"#bbb7d8",worker:"#a6c7e5",external:"#c1b3a1"};
function Orbit({reduced}:{reduced:boolean}){
 const {camera,gl,invalidate}=useThree();
 const ref=useRef<OrbitControls|null>(null);
 useEffect(()=>{
   const controls=new OrbitControls(camera,gl.domElement);ref.current=controls;
   controls.target.set(0,.15,0);controls.enableDamping=!reduced;controls.dampingFactor=.07;
   controls.enableZoom=false;controls.enablePan=false;controls.minPolarAngle=.42;controls.maxPolarAngle=1.41;controls.rotateSpeed=.55;
   const changed=()=>invalidate();
   controls.addEventListener("change",changed);controls.update();
   return()=>{controls.removeEventListener("change",changed);controls.dispose();ref.current=null;};
 },[camera,gl,reduced,invalidate]);
 useFrame(()=>ref.current?.update());
 return null;
}
function Label({name,color}:{name:string;color:string}){
 const texture=useMemo(()=>{const canvas=document.createElement("canvas");canvas.width=384;canvas.height=80;const c=canvas.getContext("2d")!;c.fillStyle="rgba(12,19,31,.91)";c.beginPath();c.roundRect(4,7,376,66,14);c.fill();c.strokeStyle=color;c.lineWidth=2;c.stroke();c.font="600 28px system-ui";c.textAlign="center";c.textBaseline="middle";c.fillStyle="#f1f4fb";c.fillText(name.length>23?name.slice(0,21)+"…":name,192,41,350);const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;return tex},[name,color]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <sprite position={[0,1.13,0]} scale={[1.88,.39,1]}><spriteMaterial map={texture} transparent depthWrite={false} depthTest={false}/></sprite>;
}
function Node({service,position,frame,selected,onSelect,reduced}:{service:Service;position:THREE.Vector3;frame:Frame|null;selected:boolean;onSelect:(id:string)=>void;reduced:boolean}){
 const metrics=frame?.nodes[service.id],status=metrics?.state||"healthy",col=palette[status],shell=kindColors[service.kind]||"#bdc7d8";
 const group=useRef<THREE.Group>(null),ring=useRef<THREE.Mesh>(null);
 const [hover,setHover]=useState(false);
 useFrame((state,delta)=>{if(group.current){const s=hover?1.12:selected?1.065:1;const rate=reduced?1:1-Math.exp(-12*delta);group.current.scale.setScalar(group.current.scale.x+(s-group.current.scale.x)*rate);}if(ring.current&&!reduced)ring.current.rotation.z=state.clock.elapsedTime*.28;});
 const isDb=service.kind==="database"||service.kind==="cache";
 return <group position={position} ref={group} onClick={e=>{e.stopPropagation();onSelect(service.id)}} onPointerOver={e=>{e.stopPropagation();setHover(true)}} onPointerOut={()=>setHover(false)}>
  <mesh position={[0,-.32,0]}><cylinderGeometry args={[.57,.64,.15,40]}/><meshStandardMaterial color="#182331" metalness={.55} roughness={.45}/></mesh>
  <mesh rotation={[-Math.PI/2,0,0]} position={[0,-.236,0]} ref={ring}><ringGeometry args={[.57,.61,48]}/><meshBasicMaterial color={col} transparent opacity={selected?1:.48} side={THREE.DoubleSide}/></mesh>
  {isDb ? <>{[0,.22,.44].map((y,i)=><mesh key={i} position={[0,y,0]}><cylinderGeometry args={[.39,.39,.17,36]}/><meshStandardMaterial color={shell} metalness={.6} roughness={.29} emissive={col} emissiveIntensity={status==="healthy"?.035:.13}/></mesh>)}<mesh position={[0,.57,0]}><cylinderGeometry args={[.4,.4,.055,36]}/><meshStandardMaterial color={col} emissive={col} emissiveIntensity={.19} roughness={.25}/></mesh></> :
  <>{[0,.22,.44].map((y,i)=><mesh key={i} position={[0,y,0]}><boxGeometry args={[.8,.17,.61]}/><meshStandardMaterial color={i===2?shell:"#52677c"} metalness={.56} roughness={.31} emissive={col} emissiveIntensity={i===2?.055:.02}/></mesh>)}{[0,.22,.44].map((y,i)=><mesh key={i} position={[.18,y,.312]}><boxGeometry args={[.25,.05,.012]}/><meshStandardMaterial color={col} emissive={col} emissiveIntensity={.75}/></mesh>)}</>}
  {(selected||hover)&&<mesh rotation={[-Math.PI/2,0,0]} position={[0,-.234,0]}><ringGeometry args={[.71,.722,64]}/><meshBasicMaterial color={col} transparent opacity={.9} side={THREE.DoubleSide}/></mesh>}
  <Label name={service.name} color={selected?col:"#455468"}/>
 </group>
}
function Link({a,b,active,reduced}:{a:THREE.Vector3;b:THREE.Vector3;active:boolean;reduced:boolean}){
 const curve=useMemo(()=>new THREE.CubicBezierCurve3(a.clone().add(new THREE.Vector3(0,.18,0)),a.clone().lerp(b,.31).add(new THREE.Vector3(0,.64,0)),a.clone().lerp(b,.69).add(new THREE.Vector3(0,.64,0)),b.clone().add(new THREE.Vector3(0,.18,0))),[a,b]);
 const pulse=useRef<THREE.Mesh>(null);
 useFrame(s=>{if(pulse.current)pulse.current.position.copy(curve.getPoint(reduced?.52:(s.clock.elapsedTime*.35+.12)%1))});
 const col=active?"#91b9df":"#dd8174";
 return <><mesh><tubeGeometry args={[curve,28,.014,6,false]}/><meshBasicMaterial color={col} transparent opacity={active?.57:.84}/></mesh><mesh ref={pulse} position={curve.getPoint(.52)}><sphereGeometry args={[.045,10,10]}/><meshBasicMaterial color={active?"#dceaff":"#f5b5a2"}/></mesh></>
}
function Dust(){
 const points=useMemo(()=>{const p=[];for(let i=0;i<170;i++){const w=Math.sin(i*7.987)*43758.5453,x=w-Math.floor(w),q=Math.sin(i*3.731)*14553.19,y=q-Math.floor(q),r=Math.sin(i*1.173)*23876.11,z=r-Math.floor(r);p.push((x-.5)*16,y*4.2-.45,(z-.5)*13)}return new Float32Array(p)},[]);
 return <points><bufferGeometry><bufferAttribute attach="attributes-position" args={[points,3]}/></bufferGeometry><pointsMaterial color="#a3bedf" size={.035} sizeAttenuation transparent opacity={.38} depthWrite={false}/></points>
}
function Scene({topology,frame,selected,onSelect,reduced}:{topology:Topology;frame:Frame|null;selected:string;onSelect:(id:string)=>void;reduced:boolean}){
 const positions=useMemo(()=>Object.fromEntries(topology.services.map((s,i)=>[s.id,new THREE.Vector3((s.x-.5)*7.6,.1+(i%3)*.13,(s.y-.5)*5.7)])),[topology]);
 return <>
  <ambientLight intensity={1.1}/><hemisphereLight args={["#c2d9ff","#283344",1.8]}/><directionalLight color="#c6e0ff" position={[4,7,3]} intensity={3.5}/><directionalLight color="#c1a6a1" position={[-4,3,-3]} intensity={1.4}/>
  <group position={[0,-.49,0]}><mesh rotation={[-Math.PI/2,0,0]}><circleGeometry args={[6.8,80]}/><meshStandardMaterial color="#0d1724" roughness={.82} metalness={.14} transparent opacity={.88}/></mesh>
  <gridHelper args={[13,26,"#344861","#24374b"]} position={[0,.005,0]}/>{[3.2,4.85,6.5].map((r,i)=><mesh key={r} position={[0,.018,0]} rotation={[-Math.PI/2,0,0]}><ringGeometry args={[r,r+.013,96]}/><meshBasicMaterial color="#6886ad" transparent opacity={.3-i*.055} side={THREE.DoubleSide}/></mesh>)}</group>
  <Dust/>
  {topology.edges.filter(e=>positions[e.source]&&positions[e.target]).map(e=><Link key={e.source+":"+e.target} a={positions[e.source]} b={positions[e.target]} active={!(frame?.nodes[e.source]?.state==="offline"||frame?.nodes[e.target]?.state==="offline"||frame?.nodes[e.target]?.state==="critical")} reduced={reduced}/>)}
  {topology.services.map(s=><Node key={s.id} service={s} position={positions[s.id]} frame={frame} selected={selected===s.id} onSelect={onSelect} reduced={reduced}/>)}
  <Orbit reduced={reduced}/>
 </>
}
class SceneBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}>{state={failed:false};static getDerivedStateFromError(){return{failed:true}};render(){return this.state.failed?this.props.fallback:this.props.children}}
let webglSupported:boolean|undefined;
function hasWebGL(){if(webglSupported!==undefined)return webglSupported;try{const context=document.createElement("canvas").getContext("webgl2",{failIfMajorPerformanceCaveat:true});webglSupported=!!context;context?.getExtension("WEBGL_lose_context")?.loseContext()}catch{webglSupported=false}return webglSupported}
export function TwinScene({topology,frame,selected,onSelect,reduced=false,active=true}:{topology:Topology|null;frame:Frame|null;selected:string;onSelect:(id:string)=>void;reduced?:boolean;active?:boolean}){
 if(!topology)return <div className="scene-fallback"><span>Initializing virtual infrastructure…</span><div className="scene-loader" aria-hidden="true"/></div>;
 const fallback=<SoftwareScene topology={topology} frame={frame} selected={selected} onSelect={onSelect} reduced={reduced} active={active}/>;
 if(!hasWebGL())return fallback;
 return <SceneBoundary fallback={fallback}><Canvas aria-label="Interactive three-dimensional infrastructure network" fallback={fallback} camera={{position:[7.7,6.9,10.9],fov:45,near:.1,far:60}} dpr={[1,1.6]} frameloop={active&&!reduced?"always":"demand"} gl={{antialias:true,alpha:true,powerPreference:"low-power"}}><Scene topology={topology} frame={frame} selected={selected} onSelect={onSelect} reduced={reduced}/></Canvas></SceneBoundary>
}
