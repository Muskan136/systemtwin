import { useEffect, useRef, type PointerEvent } from "react";
import type { Frame, Topology } from "./model";
type Vec=[number,number,number];
type Point=[number,number];
type Props={topology:Topology;frame:Frame|null;selected:string;onSelect:(id:string)=>void;reduced:boolean;active:boolean};
const statusColors={healthy:"#9ec8ed",degraded:"#e9b779",critical:"#ee9980",offline:"#d97e97"};
/** Perspective-projected, interactive Canvas renderer for devices without WebGL. */
export function SoftwareScene(props:Props){
 const canvas=useRef<HTMLCanvasElement>(null),data=useRef(props),camera=useRef({yaw:-.18,pitch:.52}),hits=useRef<{id:string;x:number;y:number;w:number;h:number}[]>([]),drag=useRef<{x:number;y:number;yaw:number;pitch:number;moved:boolean}|null>(null),dirty=useRef(true);
 useEffect(()=>{data.current=props;dirty.current=true},[props]);
 useEffect(()=>{
  const el=canvas.current!,ctx=el.getContext("2d");if(!ctx)return;
  let w=0,h=0,dpr=1,raf=0,previous=0,visible=true;
  const resize=()=>{const r=el.getBoundingClientRect();w=r.width;h=r.height;dpr=Math.min(devicePixelRatio||1,1.6);el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);dirty.current=true;};
  const ro=new ResizeObserver(resize);ro.observe(el);resize();
  const io=new IntersectionObserver(([e])=>{visible=e.isIntersecting;dirty.current=true});io.observe(el);
  function draw(t:number){
   if(!ctx||!w||!h)return;
   const {topology,frame,selected,reduced}=data.current, c=ctx;
   c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
   const {yaw,pitch}=camera.current,cs=Math.cos(yaw),sn=Math.sin(yaw),scale=Math.min(w/9.65,h/5.7),originY=h*.56;
   const rotate=([x,y,z]:Vec):Vec=>[x*cs-z*sn,y,x*sn+z*cs];
   const project=(v:Vec):Point=>{const [x,y,z]=rotate(v),s=scale/(1-z*.032-y*.012);return[w/2+x*s,originY+(z*pitch-y*.95)*s]};
   const poly=(points:Vec[],fill?:string|CanvasGradient,stroke?:string,width=1)=>{c.beginPath();points.forEach((v,i)=>{const p=project(v);i?c.lineTo(...p):c.moveTo(...p)});if(fill){c.closePath();c.fillStyle=fill;c.fill()}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}};
   const line=(a:Vec,b:Vec,stroke:string,width=1)=>poly([a,b],undefined,stroke,width);
   const ring=(x:number,y:number,z:number,r:number)=>Array.from({length:45},(_,i):Vec=>[x+Math.cos(i*Math.PI*2/44)*r,y,z+Math.sin(i*Math.PI*2/44)*r]);
   const pos:Record<string,Vec>={};topology.services.forEach((s,i)=>{pos[s.id]=[(s.x-.5)*7.6,.02+(i%3)*.13,(s.y-.5)*5.7]});
   const ground=ring(0,-.46,0,5.5);poly(ground,"rgba(10,20,32,.62)","#2c435b");
   c.save();c.beginPath();ground.forEach((v,i)=>{const p=project(v);i?c.lineTo(...p):c.moveTo(...p)});c.closePath();c.clip();
   for(let n=-6;n<=6;n+=.5){line([n,-.45,-6],[n,-.45,6],n===0?"#3b546b":"#263b50",.65);line([-6,-.45,n],[6,-.45,n],n===0?"#3b546b":"#263b50",.65)}
   c.restore();[1.8,3.5,5.3].forEach(r=>poly(ring(0,-.43,0,r),undefined,"#38536e",.6));
   for(let i=0;i<70;i++){const x=Math.sin(i*76.31)*4.7,z=Math.cos(i*27.18)*3.65,y=.14+(Math.sin(i*22.4)+1)*.9;const [px,py]=project([x,y,z]);c.fillStyle=i%4===0?"#587895":"#30465d";c.beginPath();c.arc(px,py,i%4===0?1.3:.65,0,Math.PI*2);c.fill()}
   topology.edges.forEach((edge,i)=>{
    const a=pos[edge.source],b=pos[edge.target];if(!a||!b)return;
    const failing=frame?.nodes[edge.source]?.state==="offline"||["offline","critical"].includes(frame?.nodes[edge.target]?.state||"");
    const point=(u:number):Vec=>[a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u+.21+Math.sin(u*Math.PI)*.47,a[2]+(b[2]-a[2])*u];
    const points=Array.from({length:29},(_,n)=>point(n/28));poly(points,undefined,failing?"#a2636e":"#537e9f",1.45);
    const p=project(point(reduced?.52:(t/2250+i*.127)%1));c.fillStyle=failing?"#ffbeab":"#c3e9ff";c.shadowColor=c.fillStyle;c.shadowBlur=8;c.beginPath();c.arc(...p,2.25,0,Math.PI*2);c.fill();c.shadowBlur=0;
   });
   const nodes=[...topology.services].sort((a,b)=>rotate(pos[a.id])[2]-rotate(pos[b.id])[2]);
   hits.current=[];
   for(const s of nodes){
    const [x,y,z]=pos[s.id],metrics=frame?.nodes[s.id],color=statusColors[metrics?.state||"healthy"],chosen=selected===s.id,db=s.kind==="database"||s.kind==="cache";
    poly(ring(x,-.415,z,.78),chosen?"#233e52":"#192a3c",chosen?color:"#3a536a",chosen?1.6:.8);
    if(chosen)poly(ring(x,-.4,z,1.00),undefined,color,.85);
    for(let layer=0;layer<3;layer++){
     const low=y+layer*.23,high=low+.17,topColor=layer===2?color:"#647d96",dark=layer===2?"#48657e":"#344b63";
     const r=.43, corners:Vec[]=db?Array.from({length:20},(_,i)=>[x+r*Math.cos(i*Math.PI/10),low,z+r*Math.sin(i*Math.PI/10)]):[[x-.43,low,z-.31],[x+.43,low,z-.31],[x+.43,low,z+.31],[x-.43,low,z+.31]];
     const top=corners.map(([a,_,b]):Vec=>[a,high,b]);
     const faces=corners.map((v,i)=>({v,i,z:rotate([(v[0]+corners[(i+1)%corners.length][0])/2,low,(v[2]+corners[(i+1)%corners.length][2])/2])[2]})).sort((a,b)=>a.z-b.z);
     faces.forEach(({v,i})=>poly([v,corners[(i+1)%corners.length],top[(i+1)%corners.length],top[i]],i%2===0?dark:"#263f56","#1a3043",.5));
     poly(top,topColor,"#b0cfdf",layer===2?.65:.35);
    }
    const p=project([x,y+.76,z]),base=project([x,y+.07,z]);
    c.beginPath();c.arc(p[0],p[1],2.7,0,Math.PI*2);c.fillStyle=color;c.shadowColor=color;c.shadowBlur=9;c.fill();c.shadowBlur=0;
    hits.current.push({id:s.id,x:base[0]-24,y:p[1]-6,w:48,h:Math.max(32,base[1]-p[1]+16)});
   }
   // Labels are rendered last, so they remain legible above foreground geometry.
   const occupied:{x:number;y:number;w:number;h:number}[]=[];
   for(const s of nodes){
    const [x,y,z]=pos[s.id],p=project([x,y+.89,z]),chosen=s.id===selected,color=statusColors[frame?.nodes[s.id]?.state||"healthy"];
    const font=Math.max(9,Math.min(11.5,w/54));c.font=(chosen?"650 ":"500 ")+font+"px system-ui";const name=s.name.length>22?s.name.slice(0,21)+"…":s.name;
    const bw=Math.min(c.measureText(name).width+18,w*.34),bh=font+10;let lx=Math.max(4,Math.min(w-bw-4,p[0]-bw/2)),ly=p[1]-bh-5;
    for(let i=0;i<4&&occupied.some(o=>lx<o.x+o.w+4&&lx+bw+4>o.x&&ly<o.y+o.h+3&&ly+bh+3>o.y);i++)ly-=bh+3;
    ly=Math.max(5,ly);occupied.push({x:lx,y:ly,w:bw,h:bh});
    c.strokeStyle=chosen?color:"#49637b";c.lineWidth=.7;c.beginPath();c.moveTo(p[0],p[1]);c.lineTo(lx+bw/2,ly+bh);c.stroke();
    c.beginPath();c.roundRect(lx,ly,bw,bh,5);c.fillStyle=chosen?"#24384d":"#111e2c";c.fill();c.strokeStyle=chosen?color:"#374d61";c.stroke();
    c.fillStyle=chosen?"#eff6ff":"#c9d8e8";c.textAlign="center";c.textBaseline="middle";c.fillText(name,lx+bw/2,ly+bh/2+0.5,bw-9);hits.current.push({id:s.id,x:lx,y:ly,w:bw,h:bh});
   }
  }
  function tick(t:number){const d=data.current;if(visible&&!document.hidden&&(dirty.current||(d.active&&!d.reduced&&t-previous>33))){draw(d.reduced?0:t);previous=t;dirty.current=false}raf=requestAnimationFrame(tick)}
  raf=requestAnimationFrame(tick);return()=>{cancelAnimationFrame(raf);ro.disconnect();io.disconnect()};
 },[]);
 function down(e:PointerEvent<HTMLCanvasElement>){if(e.button!==0)return;drag.current={x:e.clientX,y:e.clientY,yaw:camera.current.yaw,pitch:camera.current.pitch,moved:false};e.currentTarget.setPointerCapture(e.pointerId)}
 function move(e:PointerEvent<HTMLCanvasElement>){const d=drag.current;if(!d)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(Math.hypot(dx,dy)>4)d.moved=true;if(d.moved){camera.current={yaw:d.yaw+dx*.012,pitch:Math.max(.25,Math.min(.87,d.pitch+dy*.004))};dirty.current=true}}
 function up(e:PointerEvent<HTMLCanvasElement>){const d=drag.current;drag.current=null;if(!d||d.moved)return;const r=e.currentTarget.getBoundingClientRect(),x=e.clientX-r.x,y=e.clientY-r.y;const hit=[...hits.current].reverse().find(a=>x>=a.x&&x<=a.x+a.w&&y>=a.y&&y<=a.y+a.h);if(hit)data.current.onSelect(hit.id)}
 return <canvas ref={canvas} className="software-scene" tabIndex={0} aria-label="Interactive 3D model. Drag or use arrow keys to orbit. Select a service using the service selector." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{drag.current=null}} onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home"].includes(e.key))return;e.preventDefault();if(e.key==="Home")camera.current={yaw:-.18,pitch:.52};else if(e.key==="ArrowLeft"||e.key==="ArrowRight")camera.current.yaw+=(e.key==="ArrowLeft"?-1:1)*.16;else camera.current.pitch=Math.max(.25,Math.min(.87,camera.current.pitch+(e.key==="ArrowUp"?-.06:.06)));dirty.current=true}}/>;
}
