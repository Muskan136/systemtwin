"""Same-origin API and static frontend for SystemTwin."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
import secrets
import sqlite3
from .storage import connect
from .traces import import_export, sample_export
from .auth import Credentials, digest, password_hash, verify_password, throttle, issue_session, SESSION_AGE
import time
from pathlib import Path
from urllib.parse import urlsplit
from fastapi.responses import JSONResponse, FileResponse
from .reporting import render_report

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from .investigation import investigate
from .experiments import template_library, compare_strategies, scan_dependency_risk
from .simulator import SCENARIOS, SimulationRequest, Topology, default_topology, simulate

ROOT = Path(__file__).resolve().parent
DB = Path(os.getenv("SYSTEMTWIN_DB", str(Path.cwd()/"data"/"systemtwin.db")))
app = FastAPI(title="SystemTwin API", version="0.8.1",
              description="A simulated infrastructure lab. All results are modeled, not production telemetry.")

DATABASE_URL = os.getenv("DATABASE_URL", "")

@contextmanager
def connection():
    with connect(DB, DATABASE_URL) as c:
        yield c

def accounts_enabled():
    return bool(DATABASE_URL or os.getenv("SYSTEMTWIN_LOCAL_ACCOUNTS") == "1")

def secure_cookie(request):
    return request.url.scheme == "https" or os.getenv("SYSTEMTWIN_SECURE_COOKIE") == "1"

def account(request):
    token = request.cookies.get("systemtwin_auth", "")
    if not accounts_enabled() or not token or len(token) > 100:
        return None
    with connection() as c:
        row = c.execute("""SELECT a.id,a.username,a.workspace_id FROM auth_sessions s
            JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires>?""",
            (digest(token),time.time())).fetchone()
        return dict(row) if row else None

def guest_id(request):
    token = request.cookies.get("systemtwin", "")
    return digest(token) if token and len(token) <= 100 else None

def set_auth_cookie(request, response, token):
    response.set_cookie("systemtwin_auth",token,httponly=True,samesite="lax",secure=secure_cookie(request),max_age=SESSION_AGE)

def check_auth_limit(request, username):
    if not accounts_enabled():
        raise HTTPException(503,"Accounts require durable database storage. Continue in guest mode.")
    # Trust the peer address supplied by the ASGI server, not a client-provided header.
    peer = request.client.host if request.client else "unknown"
    with connection() as c:
        allowed_ip = throttle(c,digest("ip:"+peer),50)
        allowed_name = throttle(c,digest("name:"+username),12)
    if not (allowed_ip and allowed_name):
        raise HTTPException(429,"Too many attempts. Please retry in 15 minutes.")

@app.get("/api/account")
def account_status(request: Request):
    user = account(request)
    return {"enabled":accounts_enabled(),"storage":"postgresql" if DATABASE_URL else "sqlite",
            "durable":bool(DATABASE_URL),"username":user["username"] if user else None}

@app.post("/api/account/register",status_code=201)
def register(credentials: Credentials, request: Request, response: Response):
    username = credentials.username.lower()
    check_auth_limit(request,username)
    if account(request):
        raise HTTPException(409,"Sign out before registering another account.")
    hashed = password_hash(credentials.password)
    wid = secrets.token_hex(32)
    uid = secrets.token_hex(16)
    old = guest_id(request)
    try:
        with connection() as c:
            # Copy anonymous draft into a new account workspace, never attach the old guest token.
            guest = c.execute("SELECT topology FROM workspaces WHERE id=? AND id NOT IN (SELECT workspace_id FROM accounts)",(old,)).fetchone() if old else None
            topo = guest["topology"] if guest else default_topology().model_dump_json()
            c.execute("INSERT INTO workspaces VALUES(?,?,?,?)",(wid,topo,time.time(),time.time()))
            inserted=c.execute("INSERT INTO accounts VALUES(?,?,?,?,?) ON CONFLICT(username) DO NOTHING",(uid,username,hashed,wid,time.time()))
            if not inserted.rowcount:
                raise HTTPException(409,"Username unavailable.")
            # Guest snapshots and runs remain with the original guest session; account draft is copied.
            token = issue_session(c,uid)
    except sqlite3.IntegrityError:
        raise HTTPException(409,"Username unavailable.")
    set_auth_cookie(request,response,token)
    return {"username":username,"authenticated":True}

@app.post("/api/account/login")
def login(credentials: Credentials, request: Request, response: Response):
    username = credentials.username.lower()
    check_auth_limit(request,username)
    with connection() as c:
        row = c.execute("SELECT id,password_hash FROM accounts WHERE username=?",(username,)).fetchone()
    if not verify_password(credentials.password,row["password_hash"] if row else None):
        raise HTTPException(401,"Invalid username or password.")
    with connection() as c:
        old = request.cookies.get("systemtwin_auth","")
        if old and len(old) <= 100:
            c.execute("DELETE FROM auth_sessions WHERE token_hash=?",(digest(old),))
        token = issue_session(c,row["id"])
    set_auth_cookie(request,response,token)
    return {"username":username,"authenticated":True}

@app.post("/api/account/logout")
def logout(request: Request,response: Response):
    token = request.cookies.get("systemtwin_auth","")
    if token and len(token)<=100:
        with connection() as c:
            c.execute("DELETE FROM auth_sessions WHERE token_hash=?",(digest(token),))
    response.delete_cookie("systemtwin_auth",httponly=True,samesite="lax",secure=secure_cookie(request))
    return {"authenticated":False}

def workspace_id(request: Request, response: Response) -> str:
    user = account(request)
    if user:
        return user["workspace_id"]
    token = request.cookies.get("systemtwin")
    if token and len(token) <= 100:
        key = hashlib.sha256(token.encode()).hexdigest()
        with connection() as c:
            if c.execute("SELECT 1 FROM workspaces WHERE id=? AND id NOT IN (SELECT workspace_id FROM accounts)", (key,)).fetchone():
                return key
    token = secrets.token_urlsafe(32)
    key = hashlib.sha256(token.encode()).hexdigest()
    with connection() as c:
        c.execute("INSERT INTO workspaces VALUES(?,?,?,?)", (key, default_topology().model_dump_json(), time.time(), time.time()))
    response.set_cookie("systemtwin", token, httponly=True, samesite="lax",
                        secure=secure_cookie(request),
                        max_age=60*60*24*30)
    return key

@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Do not reflect submitted credentials or raw telemetry in validation errors.
    if request.url.path.startswith("/api/account/"):
        return JSONResponse({"detail":"Use a 3–32 character username (letters, digits, _ or -) and a 12–128 character password."},status_code=422)
    if request.url.path.startswith("/api/traces/"):
        return JSONResponse({"detail":"Expected a valid OTLP JSON object."},status_code=422)
    return await request_validation_exception_handler(request,exc)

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
    elif request.url.path in ("/app.js", "/style.css", "/workspace.css", "/experience/workspace-scene.js"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response

@app.get("/api/health")
def health():
    if DATABASE_URL:
        try:
            with connection() as c:
                c.execute("SELECT 1").fetchone()
        except Exception:
            return JSONResponse({"status":"unavailable","database":"unavailable"},status_code=503)
    return {"status":"ok","engine":"deterministic-v1","mode":"simulation","version":"0.8.1"}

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
    result = simulate(payload)
    run_id = secrets.token_hex(10)
    created = time.time()
    if record:
        wid = workspace_id(request,response)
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

@app.post("/api/investigate")
def investigate_incident(payload: SimulationRequest):
    return investigate(payload)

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
        count = c.execute("SELECT COUNT(*) AS n FROM projects WHERE workspace_id=?", (wid,)).fetchone()["n"]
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

@app.get("/api/traces/sample")
def trace_sample():
    return sample_export()

@app.post("/api/traces/import")
def trace_import(document: dict):
    try:
        return import_export(document)
    except ValueError as exc:
        raise HTTPException(422,str(exc))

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
    return FileResponse(experience if experience.is_file() else ROOT / "static" / "index.html",headers={"Cache-Control":"no-cache"})

@app.get("/workspace", include_in_schema=False)
def engineering_workspace():
    return FileResponse(ROOT / "static" / "index.html",headers={"Cache-Control":"no-cache"})

app.mount("/", StaticFiles(directory=ROOT/"static", html=True), name="frontend")
