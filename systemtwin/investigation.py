"""Explain a rehearsal by removing one known injected fault at a time.

This is a controlled counterfactual experiment, not inferred production causality.
"""
from .simulator import SimulationRequest, simulate


def investigate(req: SimulationRequest) -> dict:
    observed = simulate(req)
    baseline = simulate(req.model_copy(update={"scenario": "baseline", "target": None, "faults": []}))
    peak = min(range(len(observed["frames"])), key=lambda i: observed["frames"][i]["availability"] - baseline["frames"][i]["availability"])
    names = {s.id: s.name for s in req.topology.services}
    trials = []
    if req.scenario == "compound":
        for i, fault in enumerate(req.faults):
            others = req.faults[:i] + req.faults[i+1:]
            alternative = req.model_copy(update={"faults": others, "scenario": "compound" if others else "baseline", "target": None})
            trials.append((fault.model_dump(), simulate(alternative)))
    elif req.scenario != "baseline":
        trials.append(({"kind": req.scenario, "target": req.target, "start": 10, "end": 40 if req.scenario == "surge" else 35}, baseline))
    ranked = []
    for fault, outcome in trials:
        a, b = observed["summary"], outcome["summary"]
        ranked.append({
            **fault,
            "service_name": names.get(fault["target"], "Incoming traffic"),
            "availability_without": b["availability"],
            "gain_pp": round(b["availability"] - a["availability"], 2),
            "fewer_failed_requests": a["failed_requests"] - b["failed_requests"],
            "peak_delta_pp": round(outcome["frames"][peak]["availability"] - observed["frames"][peak]["availability"], 2),
            "series": [f["availability"] for f in outcome["frames"]],
        })
    ranked.sort(key=lambda f: f["gain_pp"], reverse=True)
    impacted = []
    for sid, name in names.items():
        drops = [round((b["nodes"][sid]["success_rate"] - a["nodes"][sid]["success_rate"]) * 100, 2)
                 for a, b in zip(observed["frames"], baseline["frames"])]
        worst = max(drops)
        if worst > 0:
            impacted.append({"id": sid, "name": name, "first_impact": next(i for i,d in enumerate(drops) if d > 0),
                             "max_loss_pp": worst, "at_peak": drops[peak]})
    impacted.sort(key=lambda p: p["max_loss_pp"], reverse=True)
    return {
        "scenario": req.scenario, "topology": req.topology.name, "duration": req.duration,
        "observed": observed["summary"], "baseline": baseline["summary"], "peak_time": peak,
        "series": [{"time": a["time"], "observed": a["availability"], "baseline": b["availability"]}
                   for a, b in zip(observed["frames"], baseline["frames"])],
        "counterfactuals": ranked, "impacted_services": impacted,
        "method": "Remove each known fault individually while holding all other inputs constant. Effects can overlap and must not be added.",
    }
