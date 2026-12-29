import os
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from systemtwin import server
from systemtwin.traces import sample_export

class UpgradeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.db=patch.object(server,"DB",Path(self.tmp.name)/"upgrade.db")
        self.url=patch.object(server,"DATABASE_URL","")
        self.flags=patch.dict(os.environ,{"SYSTEMTWIN_LOCAL_ACCOUNTS":"1"})
        for p in (self.db,self.url,self.flags): p.start()
        self.client=TestClient(server.app)
        self.creds={"username":"tester-one","password":"Example-passphrase-812"}
    def tearDown(self):
        self.client.close()
        for p in (self.flags,self.url,self.db): p.stop()
        self.tmp.cleanup()
    def test_guest_demo_does_not_offer_accounts_by_default(self):
        with patch.dict(os.environ,{"SYSTEMTWIN_LOCAL_ACCOUNTS":"0"}):
            self.assertFalse(self.client.get("/api/account").json()["enabled"])
            self.assertEqual(self.client.post("/api/account/register",json=self.creds).status_code,503)
            self.assertEqual(self.client.get("/api/workspace").status_code,200)
    def test_account_lifecycle_and_isolation(self):
        graph=self.client.get("/api/workspace").json()["topology"]
        graph["name"]="Anonymous draft"
        self.client.put("/api/workspace",json=graph)
        reg=self.client.post("/api/account/register",json=self.creds)
        self.assertEqual(reg.status_code,201,reg.text)
        self.assertIn("HttpOnly",reg.headers["set-cookie"])
        self.assertEqual(self.client.get("/api/workspace").json()["topology"]["name"],"Anonymous draft")
        graph["name"]="Private account model"
        self.client.put("/api/workspace",json=graph)
        self.assertEqual(self.client.post("/api/projects",json={"topology":graph}).status_code,201)
        token=self.client.cookies.get("systemtwin_auth")
        self.client.post("/api/account/logout")
        self.assertEqual(self.client.get("/api/workspace").json()["topology"]["name"],"Anonymous draft")
        with TestClient(server.app) as other:
            self.assertEqual(other.get("/api/projects").json(),[])
            other.cookies.set("systemtwin_auth",token)
            self.assertIsNone(other.get("/api/account").json()["username"])
            other.cookies.clear()
            self.assertEqual(other.post("/api/account/login",json=self.creds).status_code,200)
            self.assertEqual(other.get("/api/workspace").json()["topology"]["name"],"Private account model")
            self.assertEqual(len(other.get("/api/projects").json()),1)
            other.post("/api/account/logout")
            self.assertEqual(other.get("/api/projects").json(),[])
    def test_password_hash_and_no_password_echo(self):
        self.assertEqual(self.client.post("/api/account/register",json=self.creds).status_code,201)
        with server.connection() as c:
            row=c.execute("SELECT password_hash FROM accounts").fetchone()
            self.assertNotEqual(row["password_hash"],self.creds["password"])
            self.assertEqual(len(row["password_hash"]),97)
        self.client.post("/api/account/logout")
        resp=self.client.post("/api/account/login",json={"username":"tester-one","password":"secret"})
        self.assertEqual(resp.status_code,422)
        self.assertNotIn('"secret"',resp.text)
        self.assertEqual(self.client.post("/api/account/login",json={**self.creds,"password":"Not-the-real-password"}).status_code,401)
    def test_duplicate_and_csrf(self):
        self.assertEqual(self.client.post("/api/account/register",json=self.creds).status_code,201)
        self.client.post("/api/account/logout")
        self.assertEqual(self.client.post("/api/account/register",json=self.creds).status_code,409)
        self.assertEqual(self.client.post("/api/account/login",json=self.creds,headers={"Origin":"https://evil.invalid"}).status_code,403)
    def test_throttle(self):
        with server.connection() as c:
            from systemtwin.auth import digest,throttle
            for _ in range(12): self.assertTrue(throttle(c,digest("name:tester-one"),12))
        self.assertEqual(self.client.post("/api/account/login",json=self.creds).status_code,429)
    def test_sample_import_and_rehearsal(self):
        raw=self.client.get("/api/traces/sample").json()
        r=self.client.post("/api/traces/import",json=raw)
        self.assertEqual(r.status_code,200,r.text)
        b=r.json()
        self.assertEqual(b["span_count"],24)
        self.assertEqual(b["trace_count"],6)
        self.assertEqual(len(b["topology"]["services"]),4)
        self.assertEqual(len(b["topology"]["edges"]),3)
        self.assertEqual(sum(o["errors"] for o in b["observations"]),1)
        self.assertEqual(self.client.post("/api/simulate?record=false",json={"topology":b["topology"],"scenario":"baseline","traffic":220,"duration":60}).status_code,200)
        self.assertNotIn("set-cookie",r.headers)
    def test_trace_errors(self):
        for raw in ({}, {"resourceSpans":"bad"},{"resourceSpans":[{}]}):
            self.assertEqual(self.client.post("/api/traces/import",json=raw).status_code,422)
        raw=sample_export()
        first=raw["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
        first["endTimeUnixNano"]="0"
        self.assertEqual(self.client.post("/api/traces/import",json=raw).status_code,422)
    def test_preview_has_no_session_cookie(self):
        graph=self.client.get("/api/template").json()
        r=self.client.post("/api/simulate?record=false",json={"topology":graph,"scenario":"baseline","traffic":220})
        self.assertEqual(r.status_code,200)
        self.assertNotIn("set-cookie",r.headers)

@unittest.skipUnless(os.getenv("SYSTEMTWIN_TEST_POSTGRES"),"Dedicated CI PostgreSQL database not configured")
class PostgresIntegration(unittest.TestCase):
    def test_postgres_account_and_snapshot(self):
        import secrets
        with patch.object(server,"DATABASE_URL",os.environ["SYSTEMTWIN_TEST_POSTGRES"]):
            credentials={"username":"ci-"+secrets.token_hex(5),"password":"CI-passphrase-test-only"}
            with TestClient(server.app) as client:
                self.assertEqual(client.get("/api/health").status_code,200)
                r=client.post("/api/account/register",json=credentials)
                self.assertEqual(r.status_code,201,r.text)
                graph=client.get("/api/workspace").json()["topology"]
                graph["name"]="Postgres durable model"
                self.assertEqual(client.put("/api/workspace",json=graph).status_code,200)
                self.assertEqual(client.post("/api/projects",json={"topology":graph}).status_code,201)
                client.post("/api/account/logout")
            with TestClient(server.app) as client:
                self.assertEqual(client.post("/api/account/login",json=credentials).status_code,200)
                self.assertEqual(client.get("/api/workspace").json()["topology"]["name"],graph["name"])
                self.assertEqual(len(client.get("/api/projects").json()),1)
