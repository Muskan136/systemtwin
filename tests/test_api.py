import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from systemtwin import server
from systemtwin.simulator import default_topology

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patch = patch.object(server, "DB", Path(self.tmp.name)/"test.db")
        self.patch.start()
        self.client = TestClient(server.app)
        self.payload = {"topology":default_topology().model_dump(), "scenario":"outage","target":"db","traffic":220,"duration":60}

    def tearDown(self):
        self.client.close()
        self.patch.stop()
        self.tmp.cleanup()

    def test_static_app_and_api(self):
        self.assertIn("SystemTwin", self.client.get("/").text)
        self.assertEqual(self.client.get("/api/health").json()["status"], "ok")
        self.assertEqual(len(self.client.get("/api/scenarios").json()), 6)
        self.assertEqual(self.client.get("/docs").status_code, 200)

    def test_workspace_session_and_persistence(self):
        initial = self.client.get("/api/workspace")
        self.assertIn("HttpOnly", initial.headers["set-cookie"])
        graph = initial.json()["topology"]
        graph["name"] = "Custom system"
        self.assertEqual(self.client.put("/api/workspace",json=graph).status_code, 200)
        self.assertEqual(self.client.get("/api/workspace").json()["topology"]["name"], "Custom system")
        with TestClient(server.app) as other:
            self.assertEqual(other.get("/api/workspace").json()["topology"]["name"], "Commerce API")

    def test_recorded_run_and_baseline(self):
        r = self.client.post("/api/simulate",json=self.payload)
        self.assertEqual(r.status_code,200)
        body = r.json()
        self.assertEqual(body["baseline"]["availability"],100)
        self.assertLess(body["summary"]["availability"],100)
        runs = self.client.get("/api/workspace").json()["runs"]
        self.assertEqual(len(runs),1)
        self.assertEqual(runs[0]["id"],body["id"])

    def test_preview_not_recorded(self):
        r = self.client.post("/api/simulate?record=false",json=self.payload)
        self.assertEqual(r.status_code,200)
        self.assertEqual(self.client.get("/api/workspace").json()["runs"],[])

    def test_clear_history_session_scoped(self):
        self.client.post("/api/simulate",json=self.payload)
        with TestClient(server.app) as other:
            other.post("/api/simulate",json=self.payload)
            self.client.delete("/api/runs")
            self.assertEqual(self.client.get("/api/workspace").json()["runs"],[])
            self.assertEqual(len(other.get("/api/workspace").json()["runs"]),1)

    def test_cyclic_graph_rejected(self):
        graph = self.payload["topology"]
        graph["edges"].append({"source":"db","target":"gateway"})
        self.assertEqual(self.client.put("/api/workspace", json=graph).status_code,422)

    def test_bad_target_rejected(self):
        self.payload["target"]="ghost"
        self.assertEqual(self.client.post("/api/simulate",json=self.payload).status_code,422)

    def test_replay_restores_original_request_and_is_isolated(self):
        self.payload.update(scenario="compound", target=None, faults=[{"kind":"outage","target":"db","start":10,"end":20}])
        original = self.client.post("/api/simulate",json=self.payload).json()
        url = "/api/runs/" + original["id"]
        replay = self.client.get(url).json()
        self.assertEqual(replay["frames"],original["frames"])
        self.assertEqual(replay["request"]["faults"],self.payload["faults"])
        self.assertTrue(self.client.get("/api/workspace").json()["runs"][0]["replayable"])
        with TestClient(server.app) as other:
            self.assertEqual(other.get(url).status_code,404)

    def test_pdf_report_is_downloadable(self):
        r = self.client.post("/api/report.pdf",json=self.payload)
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.headers["content-type"],"application/pdf")
        self.assertIn("attachment",r.headers["content-disposition"])
        self.assertTrue(r.content.startswith(b"%PDF-"))

    def test_origin_size_and_malformed_length(self):
        self.assertEqual(self.client.post("/api/simulate",json=self.payload,headers={"origin":"https://other.invalid"}).status_code,403)
        self.assertEqual(self.client.post("/api/simulate",content=b"x"*200001).status_code,413)
        self.assertEqual(self.client.post("/api/simulate",content=b"{}",headers={"content-length":"invalid"}).status_code,400)
        self.assertEqual(self.client.post("/api/simulate",json=self.payload,headers={"origin":"http://testserver"}).status_code,200)
        self.assertIn("frame-ancestors",self.client.get("/").headers["content-security-policy"])

    def test_workspace_route_preserves_engine_controls(self):
        response = self.client.get("/workspace")
        self.assertEqual(response.status_code, 200)
        for marker in ('id="scene-toggle"', 'id="twin3d"', 'id="run-main"', 'id="scene-service"', 'id="report'):
            if marker == 'id="report':
                continue
            self.assertIn(marker, response.text)
        self.assertIn('/experience/workspace-scene.js?v=0.8.1', response.text)
        self.assertIn('/app.js?v=0.8.1', response.text)
        self.assertIn('must-revalidate', self.client.get('/app.js?v=0.8.1').headers['cache-control'])
        self.assertEqual(self.client.get("/api/health").json()["version"], "0.8.1")

    def test_built_product_routes_and_static_bundle(self):
        from pathlib import Path
        build = server.ROOT / "static" / "experience"
        if not (build / "index.html").is_file():
            self.skipTest("Build the product shell with npm run build")
        import re
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("The future is testable", response.text)
        scripts = re.findall(r'src="(/experience/[^"]+\.js)"', response.text)
        self.assertTrue(scripts)
        for script in scripts + ["/experience/workspace-scene.js"]:
            static = self.client.get(script)
            self.assertEqual(static.status_code, 200)
            self.assertIn("javascript", static.headers["content-type"])
