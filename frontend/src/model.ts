export interface Service { id:string; name:string; kind:string; replicas:number; capacity:number; latency:number; x:number; y:number }
export interface Edge { source:string; target:string; fraction:number }
export interface Topology { name:string; entry:string; services:Service[]; edges:Edge[] }
export interface NodeMetrics { state:"healthy"|"degraded"|"critical"|"offline"; rps:number; replicas:number; utilization:number|null; latency_ms:number; capacity_rps:number }
export interface Frame { time:number; traffic:number; throughput:number; availability:number; latency_ms:number; errors:number; affected:number; nodes:Record<string,NodeMetrics> }
export interface Simulation { scenario:string; duration:number; frames:Frame[]; summary:{availability:number;worst_availability:number;failed_requests:number;affected_services:number;peak_latency_ms:number}; baseline_series?: Pick<Frame,"time"|"availability"|"latency_ms"|"throughput">[] }
export type Scenario="baseline"|"outage"|"surge";
export interface SceneData { topology:Topology|null; frame:Frame|null; selected:string; enabled?:boolean; theme?:string; playing?:boolean }
export const statusName=(s?:string)=>s ? s[0].toUpperCase()+s.slice(1):"Ready";
export const number = (n?:number,d=0)=>n===undefined?"—":n.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
