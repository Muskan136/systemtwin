"""Deterministic, deliberately simplified infrastructure simulation.

Requests propagate through a directed acyclic dependency graph. Each service
has finite capacity, a latency model and an availability state. Dependency
failures flow back upstream. This is a teaching model, not a cloud capacity
planner or a prediction of a customer's real production system.
"""
from __future__ import annotations

import math
from collections import defaultdict, deque
from typing import Literal

from pydantic import BaseModel, Field, model_validator

Kind = Literal["gateway", "service", "cache", "database", "queue", "worker", "external"]
SCENARIOS = {
    "compound": {"name": "Composed incident", "detail": "Replay your custom timeline of independent faults and traffic surges.", "fault": False},
    "baseline": {"name": "Steady traffic", "detail": "Normal request load across services.", "fault": False},
    "surge": {"name": "Traffic surge", "detail": "Traffic rises to 3× normal between 10s and 40s.", "fault": False},
    "outage": {"name": "Service outage", "detail": "Selected service is offline between 10s and 35s.", "fault": True},
    "slowdown": {"name": "Dependency slowdown", "detail": "Selected service slows down and loses capacity between 10s and 35s.", "fault": True},
    "capacity": {"name": "Replica loss", "detail": "Selected service loses half its replicas between 10s and 35s.", "fault": True},
}
UNIT_COST = {"gateway": .032, "service": .05, "database": .12, "cache": .03, "queue": .025, "worker": .045, "external": .00}

class Service(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    name: str = Field(min_length=1, max_length=36)
    kind: Kind = "service"
    replicas: int = Field(default=2, ge=1, le=30)
    capacity: int = Field(default=160, ge=10, le=5000, description="Requests per second per replica")
    latency: int = Field(default=35, ge=1, le=2000, description="Base latency in milliseconds")
    x: float = Field(default=.3, ge=0, le=1)
    y: float = Field(default=.3, ge=0, le=1)

class Edge(BaseModel):
    source: str
    target: str
    fraction: float = Field(default=1, gt=0, le=1)

class Topology(BaseModel):
    name: str = Field(default="Commerce API", min_length=1, max_length=60)
    entry: str
    services: list[Service] = Field(min_length=1, max_length=16)
    edges: list[Edge] = Field(default_factory=list, max_length=48)

    @model_validator(mode="after")
    def validate_graph(self):
        ids = {s.id for s in self.services}
        if len(ids) != len(self.services):
            raise ValueError("Service IDs must be unique")
        if self.entry not in ids:
            raise ValueError("Entry service must exist")
        pairs: set[tuple[str, str]] = set()
        for edge in self.edges:
            if edge.source not in ids or edge.target not in ids:
                raise ValueError("Every connection must reference existing services")
            if edge.source == edge.target:
                raise ValueError("Self-dependencies are not supported")
            pair = (edge.source, edge.target)
            if pair in pairs:
                raise ValueError("Duplicate connections are not supported")
            pairs.add(pair)
        if len(topological_order(self)) != len(ids):
            raise ValueError("Dependencies must not form a cycle")
        return self

class ScheduledFault(BaseModel):
    kind: Literal["outage", "slowdown", "capacity", "surge"]
    target: str | None = None
    start: int = Field(ge=0, le=119)
    end: int = Field(ge=1, le=120)

class SimulationRequest(BaseModel):
    topology: Topology
    scenario: Literal["baseline", "surge", "outage", "slowdown", "capacity", "compound"] = "baseline"
    target: str | None = None
    traffic: int = Field(default=220, ge=20, le=4000)
    duration: int = Field(default=60, ge=40, le=120)
    faults: list[ScheduledFault] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def validate_target(self):
        if SCENARIOS[self.scenario]["fault"] and self.target not in {s.id for s in self.topology.services}:
            raise ValueError("Choose an existing target service")
        if self.scenario != "compound" and self.faults:
            raise ValueError("Scheduled faults require the compound scenario")
        if self.scenario == "compound":
            if not self.faults:
                raise ValueError("Compose at least one fault")
            ids = {s.id for s in self.topology.services}
            for fault in self.faults:
                if fault.start >= fault.end or fault.end > self.duration:
                    raise ValueError("Every fault requires 0 <= start < end <= duration")
                if fault.kind != "surge" and fault.target not in ids:
                    raise ValueError("Every service fault requires an existing target")
                if fault.kind == "surge" and fault.target is not None:
                    raise ValueError("Traffic surge applies to the entire system")
            for i, a in enumerate(self.faults):
                for b in self.faults[i+1:]:
                    if a.target == b.target and a.start < b.end and b.start < a.end:
                        raise ValueError("Fault windows for the same target cannot overlap")
        return self

def topological_order(topology: Topology) -> list[str]:
    incoming = {s.id: 0 for s in topology.services}
    graph = defaultdict(list)
    for edge in topology.edges:
        incoming[edge.target] += 1
        graph[edge.source].append(edge.target)
    ready = deque(s.id for s in topology.services if incoming[s.id] == 0)
    order = []
    while ready:
        node = ready.popleft()
        order.append(node)
        for target in graph[node]:
            incoming[target] -= 1
            if not incoming[target]:
                ready.append(target)
    return order

def default_topology() -> Topology:
    return Topology.model_validate({
        "name": "Commerce API", "entry": "gateway",
        "services": [
            {"id": "gateway", "name": "API Gateway", "kind": "gateway", "replicas": 3, "capacity": 260, "latency": 12, "x": .02, "y": .48},
            {"id": "api", "name": "Order API", "kind": "service", "replicas": 3, "capacity": 150, "latency": 28, "x": .29, "y": .48},
            {"id": "auth", "name": "Identity", "kind": "service", "replicas": 2, "capacity": 160, "latency": 20, "x": .59, "y": .05},
            {"id": "cache", "name": "Redis Cache", "kind": "cache", "replicas": 2, "capacity": 340, "latency": 4, "x": .59, "y": .34},
            {"id": "db", "name": "PostgreSQL", "kind": "database", "replicas": 2, "capacity": 150, "latency": 45, "x": .96, "y": .58},
            {"id": "queue", "name": "Event Queue", "kind": "queue", "replicas": 2, "capacity": 240, "latency": 10, "x": .59, "y": .90},
            {"id": "worker", "name": "Worker Pool", "kind": "worker", "replicas": 2, "capacity": 100, "latency": 65, "x": .96, "y": .90},
        ],
        "edges": [
            {"source": "gateway", "target": "api"},
            {"source": "api", "target": "auth"},
            {"source": "api", "target": "cache", "fraction": .8},
            {"source": "api", "target": "db", "fraction": .8},
            {"source": "api", "target": "queue", "fraction": .35},
            {"source": "queue", "target": "worker"},
        ],
    })

def _round(n, digits=1):
    return round(n, digits)

def simulate(req: SimulationRequest) -> dict:
    topo = req.topology
    order = topological_order(topo)
    services = {s.id: s for s in topo.services}
    adjacency = defaultdict(list)
    for edge in topo.edges:
        adjacency[edge.source].append(edge)
    cost = round(sum(s.replicas * UNIT_COST[s.kind] for s in topo.services), 3)
    frames = []
    events = []
    previous = {}
    for tick in range(req.duration + 1):
        active = 10 <= tick < 35
        scheduled = {f.target: f.kind for f in req.faults if f.start <= tick < f.end} if req.scenario == "compound" else {}
        multiplier = 3.0 if scheduled.get(None) == "surge" else 1.0
        if req.scenario == "surge" and 10 <= tick < 40:
            multiplier = 1 + 2 * min(1, (tick - 9) / 4, (40 - tick) / 4)
        traffic = max(0, req.traffic * multiplier * (1 + .025 * math.sin(tick * .63)))
        demand = defaultdict(float, {topo.entry: traffic})
        raw = {}
        for sid in order:
            service = services[sid]
            replicas = service.replicas
            slow = 1.0
            down = False
            fault = scheduled.get(sid) if req.scenario == "compound" else req.scenario if active and sid == req.target else None
            if fault:
                if fault == "outage":
                    replicas, down = 0, True
                elif fault == "capacity":
                    replicas = max(1, replicas // 2)
                elif fault == "slowdown":
                    slow = 4.0
            capacity = replicas * service.capacity / (slow ** .6)
            utilization = demand[sid] / capacity if capacity > 0 else 0.0
            local_success = 0.0 if down else min(1.0, capacity / max(demand[sid], 1e-6))
            if demand[sid] == 0 and not down:
                local_success = 1.0
            # Operational latency rises smoothly as load approaches capacity.
            latency = 600.0 if down else min(10000, service.latency * slow * (1 + 2.5 * min(utilization, 3) ** 2))
            for edge in adjacency[sid]:
                # Downstream sees locally admitted requests only.
                demand[edge.target] += demand[sid] * local_success * edge.fraction
            raw[sid] = {"capacity": capacity, "replicas": replicas, "demand": demand[sid],
                        "local_success": local_success, "utilization": utilization,
                        "local_latency": latency, "down": down}
        nodes = {}
        for sid in reversed(order):
            item = raw[sid]
            success = item["local_success"]
            dependency_latency = 0.0
            for edge in adjacency[sid]:
                dep = nodes[edge.target]
                success *= 1 - edge.fraction * (1 - dep["success_rate"])
                dependency_latency = max(dependency_latency, dep["latency_ms"] * edge.fraction)
            latency = min(10000, item["local_latency"] + dependency_latency)
            if item["down"]:
                state = "offline"
            elif success < .65:
                state = "critical"
            elif success < .98 or item["utilization"] >= .8:
                state = "degraded"
            else:
                state = "healthy"
            nodes[sid] = {
                "id": sid, "state": state, "rps": _round(item["demand"]),
                "capacity_rps": _round(item["capacity"]), "replicas": item["replicas"],
                "utilization": None if item["down"] else _round(item["utilization"] * 100), "latency_ms": _round(latency),
                "success_rate": round(success, 6), "local_success": round(item["local_success"], 6),
                "error_rate": _round((1-success)*100),
            }
        for sid in order:
            current = nodes[sid]["state"]
            if current != previous.get(sid, "healthy"):
                event_kind = "recovery" if current == "healthy" else current
                events.append({"time": tick, "service": sid, "kind": event_kind,
                               "message": f"{services[sid].name}: {previous.get(sid, 'healthy')} → {current}"})
            previous[sid] = current
        entry = nodes[topo.entry]
        frames.append({
            "time": tick, "traffic": _round(traffic), "throughput": _round(traffic*entry["success_rate"]),
            "availability": _round(entry["success_rate"]*100, 2), "latency_ms": entry["latency_ms"],
            "errors": _round(traffic*(1-entry["success_rate"])),
            "affected": sum(n["state"] != "healthy" for n in nodes.values()),
            "cost_per_hour": cost, "nodes": nodes,
        })
    worst = min(frames, key=lambda x: x["availability"])
    peak = max(frames, key=lambda x: x["latency_ms"])
    total_requests = sum(f["traffic"] for f in frames)
    avg = sum(f["throughput"] for f in frames) / max(total_requests, 1) * 100
    bottlenecks = []
    for sid in order:
        m = max((f["nodes"][sid] for f in frames), key=lambda n: n["utilization"] or 0)
        least = min(f["nodes"][sid]["local_success"] for f in frames)
        offline = any(f["nodes"][sid]["state"] == "offline" for f in frames)
        if offline or least < .98 or (m["utilization"] or 0) >= 80:
            bottlenecks.append({"id":sid, "name":services[sid].name, "peak_utilization":m["utilization"] or 0,
                                "reason":"Injected outage" if offline else "Capacity pressure" if least < .98 else "High utilization",
                                "recommendation": "Add redundancy and rehearse failover." if offline else "Increase replica capacity or reduce demand; rerun to compare."})
    summary = {"availability": _round(avg,2), "worst_availability":worst["availability"], "worst_time":worst["time"],
               "peak_latency_ms":peak["latency_ms"], "failed_requests":round(sum(f["errors"] for f in frames)),
               "affected_services":max(f["affected"] for f in frames), "cost_per_hour":cost,
               "bottlenecks":sorted(bottlenecks,key=lambda b:b["peak_utilization"],reverse=True)}
    return {"scenario":req.scenario,"target":req.target,"duration":req.duration,"traffic":req.traffic,
            "frames":frames,"events":events,"summary":summary,"faults":[f.model_dump() for f in req.faults]}
