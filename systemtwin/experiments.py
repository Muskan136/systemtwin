"""Ready-to-use topology templates and bounded what-if comparisons."""
from .simulator import Topology, SimulationRequest, default_topology, simulate

def template_library():
    commerce = default_topology()
    def create(name, specs, edges):
        services = [
            dict(id=sid, name=label, kind=kind, replicas=rep, capacity=cap, latency=lat, x=x, y=y)
            for sid,label,kind,rep,cap,lat,x,y in specs
        ]
        return Topology.model_validate(dict(name=name, entry=specs[0][0], services=services,
            edges=[dict(source=a,target=b,fraction=f) for a,b,f in edges]))
    ml = create("ML inference platform", [
        ("gateway","Inference Gateway","gateway",3,200,8,.02,.46),
        ("router","Model Router","service",3,180,15,.30,.46),
        ("features","Feature Store","database",2,160,30,.63,.05),
        ("model","GPU Inference","worker",4,90,65,.63,.48),
        ("cache","Prediction Cache","cache",2,400,5,.63,.9),
        ("logs","Telemetry Queue","queue",2,260,10,.97,.48)],
        [("gateway","router",1),("router","features",.8),("router","model",.75),("router","cache",.9),("model","logs",.6)])
    media = create("Streaming platform", [
        ("gateway","Edge Gateway","gateway",4,260,10,.02,.45),
        ("api","Playback API","service",3,200,20,.31,.45),
        ("auth","Session Auth","service",2,180,18,.62,.05),
        ("cdn","CDN Cache","cache",3,440,6,.62,.42),
        ("origin","Media Origin","database",2,160,50,.97,.42),
        ("events","Event Stream","queue",2,300,8,.62,.86),
        ("analytics","Analytics Worker","worker",2,160,40,.97,.86)],
        [("gateway","api",1),("api","auth",.6),("api","cdn",1),("cdn","origin",.3),("api","events",.5),("events","analytics",1)])
    return [
        {"id":"commerce","name":"Commerce API","description":"Orders, identity, cache and database dependencies","topology":commerce},
        {"id":"ml","name":"ML inference platform","description":"Feature retrieval, model routing and inference capacity","topology":ml},
        {"id":"streaming","name":"Streaming platform","description":"Edge traffic, playback, cache misses and event processing","topology":media},
    ]

def compare_strategies(req: SimulationRequest):
    """Run bounded, real deterministic counterfactuals; never claim live optimization."""
    base = simulate(req)["summary"]
    candidates = []
    # At most 16 individual proposals and one combined change.
    changed = req.topology.model_copy(deep=True)
    for svc in req.topology.services:
        if svc.replicas >= 30 or svc.kind == "external":
            continue
        next_topology = req.topology.model_copy(deep=True)
        edited = next(s for s in next_topology.services if s.id == svc.id)
        edited.replicas = min(30, svc.replicas + max(1, svc.replicas // 2))
        next_summary = simulate(req.model_copy(update={"topology": next_topology}))["summary"]
        candidates.append({"id":svc.id,"label":f"Scale {svc.name}","changes":[{"id":svc.id,"replicas":edited.replicas}],
                           "summary":next_summary})
        if next_summary["availability"] > base["availability"] or next_summary["peak_latency_ms"] < base["peak_latency_ms"]:
            next(s for s in changed.services if s.id == svc.id).replicas = edited.replicas
    combined = [{"id":a.id,"replicas":a.replicas} for a,b in zip(changed.services,req.topology.services) if a.replicas != b.replicas]
    if len(combined)>1:
        candidates.append({"id":"combined","label":"Combined capacity upgrade","changes":combined,
                           "summary":simulate(req.model_copy(update={"topology":changed}))["summary"]})
    for c in candidates:
        s=c["summary"]
        c["gain_pp"]=round(s["availability"]-base["availability"],2)
        c["latency_saved_ms"]=round(base["peak_latency_ms"]-s["peak_latency_ms"],1)
        c["extra_cost"]=round(s["cost_per_hour"]-base["cost_per_hour"],3)
    candidates.sort(key=lambda c:(-c["gain_pp"],-c["latency_saved_ms"],c["extra_cost"]))
    return {"baseline":base,"candidates":candidates[:6],"scenario":req.scenario,"notice":"Modeled counterfactuals; replica scaling cannot fix a complete injected outage."}


def scan_dependency_risk(req: SimulationRequest) -> dict:
    """Sweep one modeled outage per component against an identical baseline."""
    baseline = simulate(req.model_copy(update={"scenario": "baseline", "target": None, "faults": []}))
    rows = []
    severity = {"healthy": 0, "degraded": 1, "critical": 2, "offline": 3}
    for component in req.topology.services:
        outage = simulate(req.model_copy(update={"scenario": "outage", "target": component.id, "faults": []}))
        impacted = set()
        for normal, stressed in zip(baseline["frames"], outage["frames"]):
            for sid, node in stressed["nodes"].items():
                old = normal["nodes"][sid]
                if severity[node["state"]] > severity[old["state"]] or node["success_rate"] < old["success_rate"] - 1e-6:
                    impacted.add(sid)
        summary = outage["summary"]
        rows.append({
            "id": component.id, "name": component.name, "kind": component.kind,
            "loss_pp": round(baseline["summary"]["availability"] - summary["availability"], 2),
            "worst_availability": summary["worst_availability"],
            "extra_failed_requests": summary["failed_requests"] - baseline["summary"]["failed_requests"],
            "blast_radius": len(impacted),
            "affected": [s.name for s in req.topology.services if s.id in impacted],
        })
    rows.sort(key=lambda r: (-r["loss_pp"], -r["extra_failed_requests"], r["id"]))
    return {
        "baseline": baseline["summary"], "rows": rows, "traffic": req.traffic, "duration": req.duration,
        "notice": "Modeled outage impact, not failure probability. Each component is taken offline independently between seconds 10 and 35."
    }
