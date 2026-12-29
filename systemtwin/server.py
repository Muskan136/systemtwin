"""Same-origin API and static frontend for SystemTwin."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
import secrets
import sqlite3
import time
from pathlib import Path
from urllib.parse import urlsplit
from fastapi.responses import JSONResponse, FileResponse
from .reporting import render_report

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from .experiments import template_library, compare_strategies, scan_dependency_risk
from .simulator import SCENARIOS, SimulationRequest, Topology, default_topology, simulate

ROOT = Path(__file__).resolve().parent
DB = Path(os.getenv("SYSTEMTWIN_DB", str(Path.cwd()/"data"/"systemtwin.db")))
app = FastAPI(title="SystemTwin API", version="0.6.0",
              description="A simulated infrastructure lab. All results are modeled, not production telemetry.")

@contextmanager
def connection():
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript("""
      CREATE TABLE IF NOT EXISTS workspaces(
        id TEXT PRIMARY KEY, topology TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        created REAL NOT NULL, scenario TEXT NOT NULL, target TEXT, traffic INTEGER NOT NULL,
        summary TEXT NOT NULL, topology TEXT NOT NULL, request_json TEXT);
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL, topology TEXT NOT NULL, created REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS projects_workspace ON projects(workspace_id, created DESC);
      CREATE INDEX IF NOT EXISTS runs_workspace ON runs(workspace_id, created DESC);
    """)
    try:
        if "request_json" not in {r["name"] for r in c.execute("PRAGMA table_info(runs)")}:
            try:
                c.execute("ALTER TABLE runs ADD COLUMN request_json TEXT")
            except sqlite3.OperationalError:
                if "request_json" not in {r["name"] for r in c.execute("PRAGMA table_info(runs)")}:
                    raise
        with c:
            yield c
    finally:
        c.close()

def workspace_id(request: Request, response: Response) -> str:
    token = request.cookies.get("systemtwin")
    if token and len(token) <= 100:
        key = hashlib.sha256(token.encode()).hexdigest()
        with connection() as c:
            if c.execute("SELECT 1 FROM workspaces WHERE id=?", (key,)).fetchone():
                return key
    token = secrets.token_urlsafe(32)
    key = hashlib.sha256(token.encode()).hexdigest()
    with connection() as c:
        c.execute("INSERT INTO workspaces VALUES(?,?,?,?)", (key, default_topology().model_dump_json(), time.time(), time.time()))
    response.set_cookie("systemtwin", token, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https" or os.getenv("SYSTEMTWIN_SECURE_COOKIE") == "1",
                        max_age=60*60*24*30)
    return key

@app.middleware("http")
async def headers(request: Request, call_next):
    if request.method in ("POST", "PUT", "DELETE") and request.url.path.startswith("/api/"):
        origin = request.headers.get("origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme not in ("http", "https") or parsed.netloc != request.url.netloc:
                return JSONResponse({"detail":"Cross-origin mutation rejected"}, status_code=403)
        try:
            length = int(request.headers.get("content-length", "0") or 0)
            if length < 0:
                raise ValueError()
        except ValueError:
            return JSONResponse({"detail":"Invalid Content-Length"}, status_code=400)
        if length > 200_000 or (request.method != "DELETE" and len(await request.body()) > 200_000):
            return JSONResponse({"detail":"Request too large"}, status_code=413)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if not request.url.path.startswith(("/docs", "/redoc")):
        response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response

@app.get("/api/health")
def health():
    return {"status":"ok","engine":"deterministic-v1","mode":"simulation","version":"0.6.0"}

@app.get("/api/scenarios")
def scenarios():
    return SCENARIOS

@app.get("/api/workspace")
def get_workspace(request: Request, response: Response):
    wid = workspace_id(request,response)
    with connection() as c:
        row = c.execute("SELECT topology FROM workspaces WHERE id=?", (wid,)).fetchone()
        runs = c.execute("SELECT id, created, scenario, target, traffic, summary, request_json IS NOT NULL AS replayable FROM runs WHERE workspace_id=? ORDER BY created DESC LIMIT 15", (wid,)).fetchall()
    return {"topology":json.loads(row["topology"]),"runs":[{**dict(r), "summary":json.loads(r["summary"])} for r in runs]}

@app.put("/api/workspace")
def save_workspace(topology: Topology, request: Request, response: Response):
    wid = workspace_id(request,response)
    with connection() as c:
        c.execute("UPDATE workspaces SET topology=?,updated=? WHERE id=?", (topology.model_dump_json(),time.time(),wid))
    return {"saved":True}

@app.post("/api/simulate")
def run_simulation(payload: SimulationRequest, request: Request, response: Response, record: bool = True):
    wid = workspace_id(request,response)
    result = simulate(payload)
    run_id = secrets.token_hex(10)
    created = time.time()
    if record:
        with connection() as c:
            c.execute("INSERT INTO runs(id,workspace_id,created,scenario,target,traffic,summary,topology,request_json) VALUES(?,?,?,?,?,?,?,?,?)",
                      (run_id,wid,created,payload.scenario,payload.target,payload.traffic,
                       json.dumps(result["summary"]),payload.topology.model_dump_json(),payload.model_dump_json()))
            c.execute("DELETE FROM runs WHERE workspace_id=? AND id NOT IN (SELECT id FROM runs WHERE workspace_id=? ORDER BY created DESC LIMIT 15)",(wid,wid))
    return simulation_response(payload, result, run_id, created)

def simulation_response(payload, result, run_id, created):
    baseline = simulate(payload.model_copy(update={"scenario":"baseline","target":None,"faults":[]})) if payload.scenario != "baseline" else result
    # Thin baseline series for chart overlays, without duplicating node frames.
    baseline_series = [{k:f[k] for k in ("time","availability","latency_ms","throughput")} for f in baseline["frames"]]
    return {**result, "baseline":baseline["summary"], "baseline_series": baseline_series, "id":run_id, "created":created}

@app.get("/api/runs/{run_id}")
def replay_run(run_id: str, request: Request, response: Response):
    wid = workspace_id(request, response)
    with connection() as c:
        row = c.execute("SELECT request_json, created FROM runs WHERE id=? AND workspace_id=?", (run_id,wid)).fetchone()
    if not row:
        raise HTTPException(404, "Rehearsal not found")
    if not row["request_json"]:
        raise HTTPException(409, "This rehearsal predates replay support")
    payload = SimulationRequest.model_validate_json(row["request_json"])
    return {**simulation_response(payload, simulate(payload), run_id, row["created"]), "request":payload.model_dump()}

@app.post("/api/report.pdf")
def pdf_report(payload: SimulationRequest):
    result = simulate(payload)
    baseline = simulate(payload.model_copy(update={"scenario":"baseline", "target":None, "faults":[]}))
    pdf = render_report(payload, result, baseline)
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition":"attachment; filename=systemtwin-report.pdf"})

@app.get("/api/templates")
def templates():
    return template_library()

@app.post("/api/compare")
def compare(payload: SimulationRequest):
    return compare_strategies(payload)

@app.post("/api/risk")
def risk(payload: SimulationRequest):
    return scan_dependency_risk(payload)

class ProjectSnapshot(BaseModel):
    topology: Topology

@app.get("/api/projects")
def projects(request: Request, response: Response):
    wid = workspace_id(request, response)
    with connection() as c:
        rows = c.execute("SELECT id, name, created, topology FROM projects WHERE workspace_id=? ORDER BY created DESC", (wid,)).fetchall()
    return [{"id": r["id"], "name": r["name"], "created": r["created"],
             "topology": json.loads(r["topology"])} for r in rows]

@app.post("/api/projects", status_code=201)
def save_project(payload: ProjectSnapshot, request: Request, response: Response):
    wid = workspace_id(request, response)
    pid = secrets.token_hex(10)
    with connection() as c:
        count = c.execute("SELECT COUNT(*) FROM projects WHERE workspace_id=?", (wid,)).fetchone()[0]
        if count >= 12:
            raise HTTPException(409, "Workspace supports 12 snapshots. Remove one before saving.")
        c.execute("INSERT INTO projects VALUES(?,?,?,?,?)",
                  (pid, wid, payload.topology.name, payload.topology.model_dump_json(), time.time()))
    return {"id": pid, "saved": True}

@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str, request: Request, response: Response):
    wid = workspace_id(request, response)
    with connection() as c:
        if not c.execute("DELETE FROM projects WHERE id=? AND workspace_id=?", (project_id, wid)).rowcount:
            raise HTTPException(404, "Snapshot not found")
    return {"deleted": True}

@app.get("/api/template")
def template():
    return default_topology()

@app.delete("/api/runs")
def clear_runs(request: Request, response: Response):
    wid = workspace_id(request,response)
    with connection() as c:
        c.execute("DELETE FROM runs WHERE workspace_id=?", (wid,))
    return {"cleared":True}

@app.get("/", include_in_schema=False)
def product_home():
    experience = ROOT / "static" / "experience" / "index.html"
    # The Docker build generates the React product shell. Source-only launches
    # still offer the fully functional engineering workspace.
    return FileResponse(experience if experience.is_file() else ROOT / "static" / "index.html")

@app.get("/workspace", include_in_schema=False)
def engineering_workspace():
    return FileResponse(ROOT / "static" / "index.html")

app.mount("/", StaticFiles(directory=ROOT/"static", html=True), name="frontend")
