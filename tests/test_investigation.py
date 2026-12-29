from fastapi.testclient import TestClient
from systemtwin.server import app
from systemtwin.simulator import default_topology

def _payload(scenario="outage", **k):
    return {"topology": default_topology().model_dump(), "scenario":scenario, "target":"db" if scenario=="outage" else None, "traffic":220, "duration":60, **k}

import unittest

class InvestigationTests(unittest.TestCase):
    def test_outage_isolation(self):
        with TestClient(app) as c:
            r=c.post("/api/investigate",json=_payload())
        self.assertEqual(r.status_code,200)
        d=r.json()
        self.assertEqual(len(d["series"]),61)
        self.assertEqual(d["counterfactuals"][0]["availability_without"],d["baseline"]["availability"])
        self.assertGreater(d["counterfactuals"][0]["gain_pp"],0)
        self.assertEqual(d["peak_time"],10)
        self.assertIn("db",[s["id"] for s in d["impacted_services"]])

    def test_compound_isolation_keeps_other_fault(self):
        faults=[{"kind":"outage","target":"db","start":10,"end":35},{"kind":"surge","target":None,"start":20,"end":40}]
        with TestClient(app) as c:
            d=c.post("/api/investigate",json=_payload("compound",faults=faults)).json()
        self.assertEqual(len(d["counterfactuals"]),2)
        for f in d["counterfactuals"]:
            self.assertEqual(len(f["series"]),61)
        self.assertTrue(all(f["availability_without"] < d["baseline"]["availability"] for f in d["counterfactuals"]))

    def test_baseline_has_no_injected_faults(self):
        with TestClient(app) as c:
            d=c.post("/api/investigate",json=_payload("baseline")).json()
        self.assertEqual(d["counterfactuals"],[])
        self.assertEqual(d["impacted_services"],[])
        self.assertEqual(d["observed"],d["baseline"])
