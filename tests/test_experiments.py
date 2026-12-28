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
