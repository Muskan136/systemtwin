import unittest
from pydantic import ValidationError
from systemtwin.simulator import default_topology, simulate, SimulationRequest, Topology

class SimulatorTests(unittest.TestCase):
    def run_scenario(self, scenario="baseline", target=None, **kwargs):
        return simulate(SimulationRequest(topology=kwargs.pop("topology", default_topology()), scenario=scenario, target=target, **kwargs))

    def test_baseline(self):
        result = self.run_scenario()
        self.assertEqual(len(result["frames"]), 61)
        self.assertEqual(result["summary"]["availability"], 100)
        self.assertEqual(result["summary"]["failed_requests"], 0)
        self.assertAlmostEqual(result["summary"]["cost_per_hour"], .786)
        self.assertEqual(result, self.run_scenario())

    def test_outage_propagates_and_recovers(self):
        r = self.run_scenario("outage", "db")
        self.assertEqual(r["frames"][9]["availability"], 100)
        self.assertEqual(r["frames"][10]["availability"], 20)
        self.assertEqual(r["frames"][20]["nodes"]["db"]["state"], "offline")
        self.assertIsNone(r["frames"][20]["nodes"]["db"]["utilization"])
        self.assertEqual(r["frames"][20]["nodes"]["gateway"]["state"], "critical")
        self.assertEqual(r["frames"][35]["availability"], 100)
        self.assertTrue(any(e["kind"] == "recovery" for e in r["events"]))
        self.assertGreater(r["summary"]["failed_requests"], 0)

    def test_surge_saturates(self):
        r = self.run_scenario("surge")
        self.assertGreater(r["frames"][20]["traffic"], 600)
        self.assertLess(r["summary"]["availability"], 100)
        self.assertTrue(r["summary"]["bottlenecks"])
        self.assertEqual(r["frames"][40]["availability"], 100)

    def test_replica_loss_and_recovery(self):
        r = self.run_scenario("capacity", "db")
        self.assertEqual(r["frames"][20]["nodes"]["db"]["replicas"], 1)
        self.assertEqual(r["frames"][35]["nodes"]["db"]["replicas"], 2)
        self.assertLess(r["frames"][20]["availability"], 100)

    def test_slowdown_changes_latency(self):
        r = self.run_scenario("slowdown", "db")
        self.assertGreater(r["frames"][20]["nodes"]["db"]["latency_ms"], r["frames"][0]["nodes"]["db"]["latency_ms"])
        self.assertGreater(r["summary"]["peak_latency_ms"], self.run_scenario()["summary"]["peak_latency_ms"])

    def test_capacity_change_improves_surge(self):
        raw = default_topology().model_dump()
        for node in raw["services"]:
            node["replicas"] = 10
        r = self.run_scenario("surge", topology=Topology.model_validate(raw))
        self.assertGreater(r["summary"]["availability"], self.run_scenario("surge")["summary"]["availability"])

    def test_graph_rejects_cycles(self):
        raw = default_topology().model_dump()
        raw["edges"].append({"source":"db","target":"gateway"})
        with self.assertRaises(ValidationError):
            Topology.model_validate(raw)

    def test_graph_rejects_unknown_dependency(self):
        raw = default_topology().model_dump()
        raw["edges"].append({"source":"db","target":"ghost"})
        with self.assertRaises(ValidationError):
            Topology.model_validate(raw)

    def test_duplicate_dependency(self):
        raw = default_topology().model_dump()
        raw["edges"].append(raw["edges"][0])
        with self.assertRaises(ValidationError):
            Topology.model_validate(raw)

    def test_fault_requires_valid_target(self):
        with self.assertRaises(ValidationError):
            self.run_scenario("outage", "unknown")

    def test_traffic_bounds(self):
        with self.assertRaises(ValidationError):
            self.run_scenario(traffic=0)

    def test_compound_timeline_and_recovery(self):
        payload = dict(topology=default_topology(), scenario="compound", faults=[
            dict(kind="outage", target="db", start=5, end=25),
            dict(kind="surge", target=None, start=15, end=35),
        ])
        req = SimulationRequest(**payload)
        r = simulate(req)
        self.assertEqual(r["frames"][4]["availability"], 100)
        self.assertEqual(r["frames"][5]["nodes"]["db"]["state"], "offline")
        self.assertGreater(r["frames"][18]["traffic"], 600)
        self.assertNotEqual(r["frames"][25]["nodes"]["db"]["state"], "offline")
        self.assertEqual(r["frames"][35]["availability"], 100)
        self.assertEqual(r, simulate(req))

    def test_compound_rejects_conflicting_windows(self):
        with self.assertRaises(ValidationError):
            SimulationRequest(topology=default_topology(), scenario="compound", faults=[
                dict(kind="outage", target="db", start=5, end=25),
                dict(kind="slowdown", target="db", start=20, end=35),
            ])
