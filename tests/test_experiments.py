import unittest
from fastapi.testclient import TestClient
from systemtwin import server
from systemtwin.experiments import template_library, compare_strategies
from systemtwin.simulator import default_topology, SimulationRequest, simulate

class ExperimentsTests(unittest.TestCase):
    def test_templates_valid(self):
        library = template_library()
        self.assertEqual(len(library), 3)
        for t in library:
            self.assertEqual(len(simulate(SimulationRequest(topology=t["topology"]))["frames"]), 61)

    def test_compare_does_not_mutate_topology(self):
        t = default_topology()
        before = t.model_dump()
        r = compare_strategies(SimulationRequest(topology=t, scenario="surge"))
        self.assertEqual(before,t.model_dump())
        self.assertTrue(r["candidates"])
        self.assertTrue(any(c["gain_pp"]>0 for c in r["candidates"]))
        for c in r["candidates"]:
            self.assertGreaterEqual(c["extra_cost"],0)

    def test_compare_api(self):
        with TestClient(server.app) as c:
            self.assertEqual(len(c.get("/api/templates").json()),3)
            r = c.post("/api/compare",json={"topology":default_topology().model_dump(),"scenario":"surge","traffic":220})
            self.assertEqual(r.status_code,200)
            self.assertIn("candidates",r.json())

    def test_dependency_risk_is_deterministic(self):
        from systemtwin.experiments import scan_dependency_risk
        t = default_topology()
        req = SimulationRequest(topology=t)
        result = scan_dependency_risk(req)
        self.assertEqual(result, scan_dependency_risk(req))
        self.assertEqual(len(result["rows"]), 7)
        self.assertEqual(result["rows"][0]["loss_pp"], result["rows"][1]["loss_pp"])
        self.assertEqual(result["baseline"]["availability"], 100.0)
        self.assertGreater(next(r for r in result["rows"] if r["id"] == "db")["loss_pp"], 0)
        self.assertEqual(req.scenario, "baseline")

    def test_risk_api_and_snapshot_isolation(self):
        with TestClient(server.app) as first, TestClient(server.app) as second:
            topology = default_topology().model_dump()
            result = first.post("/api/risk", json={"topology": topology})
            self.assertEqual(result.status_code, 200)
            self.assertEqual(len(result.json()["rows"]), 7)
            saved = first.post("/api/projects", json={"topology": topology})
            self.assertEqual(saved.status_code, 201)
            pid = saved.json()["id"]
            self.assertIn(pid, [p["id"] for p in first.get("/api/projects").json()])
            self.assertEqual(second.get("/api/projects").json(), [])
            self.assertEqual(second.delete("/api/projects/" + pid).status_code, 404)
            self.assertEqual(first.delete("/api/projects/" + pid).status_code, 200)

    def test_composed_incident_api_returns_baseline_series(self):
        with TestClient(server.app) as client:
            p = {"topology": default_topology().model_dump(), "scenario": "compound", "faults":[
                {"kind":"outage","target":"db","start":5,"end":25},
                {"kind":"surge","target":None,"start":15,"end":35},
            ]}
            r = client.post("/api/simulate?record=false", json=p)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(len(r.json()["baseline_series"]), 61)
            self.assertEqual(r.json()["baseline"]["availability"], 100)
            self.assertEqual(r.json()["frames"][10]["nodes"]["db"]["state"], "offline")
            self.assertEqual(client.post("/api/risk", json=p).status_code, 200)
            self.assertEqual(client.post("/api/compare", json=p).status_code, 200)
