# SystemTwin

**Rehearse infrastructure failures before they happen.**

[Live product experience](https://systemtwin-lrls.onrender.com) · [Simulation workspace](https://systemtwin-lrls.onrender.com/workspace) · [Live API explorer](https://systemtwin-lrls.onrender.com/docs) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md)

![CI](https://github.com/Muskan136/systemtwin/actions/workflows/ci.yml/badge.svg)

SystemTwin is an interactive infrastructure resilience lab for designing service dependency graphs, injecting faults, and comparing modeled system performance before making architecture decisions. The application connects a FastAPI simulation engine, a SQLite workspace and a React/TypeScript interactive product experience and responsive operations console.

> **Status:** Working MVP · deterministic simulation, not a connected production digital twin. No API key or cloud account required to run locally.

![SystemTwin v0.8 — cinematic, interactive virtual infrastructure atlas](docs/screenshots/21-atlas-home.jpg)

## New in v0.8 — Atlas experience and incident investigation

[Explore the Atlas](https://systemtwin-lrls.onrender.com/) · [Open Incident Investigation](https://systemtwin-lrls.onrender.com/workspace?view=investigate)

- New full-width 3D scene, interactive scenario strip, time scrubbing, clickable services, baseline replay and pointer-responsive lighting.
- Warm mineral typography and surfaces, graphite visualization stage, Carbon and Aubergine appearance options, collapsible workspace navigation and keyboard-accessible scene controls.
- Incident Investigation runs controlled counterfactuals: remove a known injected fault while holding the remaining conditions constant, then calculate modeled success changes and per-service propagation impact.
- No external model/API key needed. These computations are deterministic and the experiments do not touch production infrastructure.

![Atlas workspace — selectable 3D architecture and engineering controls](docs/screenshots/22-atlas-workspace.jpg)

![Investigation — compare observed rehearsal, no-fault baseline and removal of a selected fault](docs/screenshots/23-incident-investigation.jpg)

### Investigation API example

```python
import requests

base = "https://systemtwin-lrls.onrender.com"
topology = requests.get(f"{base}/api/template", timeout=20).json()
result = requests.post(
    f"{base}/api/investigate",
    json={"topology": topology, "scenario": "outage", "target": "db",
          "traffic": 220, "duration": 60, "faults": []},
    timeout=30,
).json()
print(result["counterfactuals"][0]["gain_pp"])  # percentage-point improvement
```

The analysis does not infer unknown root causes from production logs. Effects of overlapping faults are not additive; each trial holds other faults constant.

## New in v0.7 — Trace intelligence and account-ready storage

[Open Trace Intelligence](https://systemtwin-lrls.onrender.com/workspace?view=traces)

- **OpenTelemetry trace imports:** bring an OTLP JSON trace export, discover a bounded service dependency graph, review observed p50/p95 span duration, errors and missing parents, and explicitly apply the graph to the simulation.
- **Evidence versus assumptions:** local latency is approximated from child-subtracted median span duration. Replica count and capacity are editable defaults, not inferred from span samples.
- **Account-ready persistence:** PostgreSQL adapter, username/password registration and login, opaque revocable sessions, scrypt password hashing and database-backed attempt throttling. Account workspaces are isolated from guests and other users. Registration copies the current guest topology only.
- **Guest fallback:** the free public deployment retains the anonymous demo when `DATABASE_URL` is not configured. Local SQLite is ephemeral on free Render. Do not use anonymous guest storage for sensitive or irreplaceable work.

![Trace intelligence: computed dependencies from a synthetic OTLP export](docs/screenshots/19-trace-intelligence.jpg)

![Rehearsing a Payments outage in the imported architecture](docs/screenshots/20-trace-outage.jpg)

### Try the trace workflow

1. Open **Trace import**, choose **Try sample traces** (synthetic example) or upload an OTLP JSON file.
2. Inspect the graph, observed span statistics, and model assumptions.
3. Export the topology or choose **Open in simulator** and confirm replacing the current architecture.
4. Rehearse fault scenarios, run the risk scan and compare remedies.

### Configure accounts and PostgreSQL

- For local testing only, set `SYSTEMTWIN_LOCAL_ACCOUNTS=1` before starting the server. SQLite retains accounts on your own disk.
- For a hosted environment, set the secret `DATABASE_URL` to a dedicated PostgreSQL database URL through the host's environment-variable settings; tables initialize automatically. Use an internal URL for same-region Render infrastructure. The app does not silently fall back to SQLite when a configured database is unreachable.
- Back up guest architectures before introducing a new database; guest data is not automatically migrated between SQLite and PostgreSQL.
- Password recovery, email verification, organization membership and production security review remain future work. Do not enable public account registration on a short-lived database without clearly disclosing its expiry.
- Free Render PostgreSQL expires after 30 days; the default live demo deliberately does not provision an expiring database without approval.

## From v0.6 — The virtual infrastructure experience

SystemTwin now separates its product storytelling from its engineering workspace, with one FastAPI simulation backend shared by both.

- **Interactive architectural model:** orbit a live, selectable three-dimensional service topology. React Three Fiber and Three.js render meshes, network connections, service status and data pulses with WebGL; a perspective-projected Canvas renderer supports devices without WebGL.
- **Real scenario playground:** switch baseline, PostgreSQL outage and traffic surge; play or scrub the actual API-computed time series; inspect any service. Landing previews do not record a saved run.
- **Motion system:** GSAP and ScrollTrigger, Framer Motion, Lenis, cursor-responsive magnetic controls, and reduced-motion alternatives.
- **Engineering workspace:** restructured navigation and responsive visual hierarchy, Cloud, Midnight and Indigo appearances, editable 2D and interactive 3D network views, keyboard-accessible controls and deep links to analysis.
- **Delivery:** TypeScript type checking and Vite production build in CI, a multi-stage Docker build, preserved FastAPI endpoints and SQLite storage.

![Interactive 3D simulation workspace, service selection and actual telemetry](docs/screenshots/17-workspace-orbit.jpg)

![Interactive workflow storytelling and linked simulation results](docs/screenshots/18-workflow-story.jpg)

### Architecture at a glance

```text
React / TypeScript product experience ──┐
Three.js / Canvas 3D workspace ─────────┼── FastAPI ── deterministic simulator
Editable JavaScript operations console ─┘       └── SQLite / PDF reports
```

## From v0.5 — Mission control (previous interface)

![SystemTwin v0.5 — Signal mission control, fault trace, real metric sparklines and a network overview](docs/screenshots/13-signal-console.jpg)

A ground-up interface redesign built around an interactive network twin: custom self-hosted Space Grotesk, DM Sans and DM Mono typography, horizontal workspace navigation, crisp data-dense layout, and three distinct palettes — Signal, Ceramic and Ultraviolet.

- **Network overview:** click to inspect a component or navigate a zoomed network; automatic dependency layout follows a topological ordering and saves node positions.
- **Metric sparklines:** every line uses the actual simulated frame series and highlights the active cursor.
- **Fault timeline:** actual scheduled fault windows displayed beneath playback controls.
- **Replay archive:** restore the original validated request (architecture, scenario, traffic and fault windows) for new saved runs. Legacy runs retain summaries only.
- **Server-side report:** download a generated PDF with modeled success curves, baseline comparison, findings and model limitations. JSON and print remain supported.
- **API hardening:** same-origin mutation checks, payload limits, Content Security Policy and session-isolated replay.

![Ultraviolet incident composer with independent outage and surge windows](docs/screenshots/14-ultraviolet-incidents.jpg)

![Ceramic risk atlas showing independent service-failure impact](docs/screenshots/15-ceramic-risk.jpg)

The demo requires no external API token. On free Render, SQLite files are ephemeral across deployments and instance restarts. Download JSON backups before relying on saved projects; durable production storage and authentication remain roadmap work.

## From v0.4 — interactive incident design (previous interface)

**Compose a failure sequence rather than choosing one canned scenario.** Drag independent fault windows on the timeline, overlap a traffic surge and component outages, and replay the computed consequences at any second.

![Incident composer in Graphite with overlapping database failure and traffic surge](docs/screenshots/11-incident-composer.jpg)

- **Incident composer:** up to five independently scheduled outage, slowdown, replica-loss or surge windows. Start/end handles, numeric inputs, conflict validation and editable base traffic.
- **Network lens:** explore transitive upstream callers or downstream dependencies of the selected service; visually dim unrelated nodes and links.
- **Expanded map:** focus on network exploration, inject an outage directly on the selected node, animate request flow, jump between state changes or scrub the timeline.
- **Baseline overlay:** compare the actual baseline trace against your scenario; hover over telemetry for time-specific values and use arrow keys to scrub.
- **Composed counterfactuals:** take the same fault schedule into What-if studio to evaluate capacity alternatives.

### Try the interactive demo

1. Open the [workspace](https://systemtwin-lrls.onrender.com/workspace), choose an appearance, and open **Incident composer**.
2. Overlap a PostgreSQL outage and a traffic surge. Move their time handles and click **Rehearse incident**.
3. Select PostgreSQL, click **Upstream**, and expand the map to isolate its dependency chain.
4. Jump to the next state change, examine the telemetry baseline, and open What-if studio to compare changes.



## Product direction

SystemTwin is being developed as a **pre-production resilience rehearsal platform**. The initial customer hypothesis is small SaaS engineering teams that need a faster way to discuss architecture risk without running destructive production chaos experiments.

- **Design:** construct or import a service graph and set capacity constraints.
- **Rehearse:** simulate a failure or traffic surge, inspect its blast radius, compare mitigation strategies.
- **Decide:** export evidence for an engineering review, then save a reusable architecture snapshot.

The MVP validates the workflow in a reproducible model; real telemetry ingestion, shared organization workspaces and calibrated accuracy are the next milestones. No claims of paying customers or production validation are made.

## Included from v0.3 (historical screenshots)

| Capability | Engineering implementation |
| --- | --- |
| Porcelain, Midnight and Graphite | Complete theme token systems, native appearance selector, persisted preference, theme-aware canvas charts and graph colors |
| Dependency risk scan | Real baseline plus one independent fault simulation per service, sorted by modeled request-success loss; blast radius and incremental failed requests |
| Architecture library | Named server-side snapshots, session isolation, JSON backup and restore |
| Report preview | Printable rehearsal summary, browser Save as PDF and full JSON evidence export |

### Midnight — dependency risk

![Actual dependency risk scan for the Commerce API](docs/screenshots/09-midnight-risk.jpg)

### Graphite — what-if studio

![Actual counterfactual capacity comparison for a traffic surge](docs/screenshots/10-graphite-studio.jpg)

## Why SystemTwin?

A change to one service can have consequences across an entire application. SystemTwin turns abstract architecture diagrams into executable, inspectable scenarios. It helps developers, students, SREs and platform engineers understand which dependencies are fragile and which capacity changes are worth testing.

## Included from v0.2 (historical screenshots)

- **What-if studio:** run actual counterfactual simulations for candidate replica changes; compare modeled success, latency, and illustrative cost, and apply a selected strategy.
- **Architecture templates:** Commerce API, ML inference platform, streaming platform.
- **Quick scenario controls:** choose any fault from the interactive scenario strip.
- **Success objective:** adjust a modeled SLO and see how many sampled seconds miss it.
- **Command palette:** Ctrl/Cmd + K opens quick actions, including topology JSON import/export.
- **Service search:** highlight matching components in the graph.
- **Interactive event timeline:** jump to an event and inspect its service; click the telemetry chart to scrub.
- **History search and CSV export:** find previous rehearsals and take their summaries offline.

![What-if studio with computed strategy results](docs/screenshots/05-what-if-studio.jpg)

![Architecture template picker](docs/screenshots/06-template-picker.jpg)

## Explore the product

| Feature | What you can do |
| --- | --- |
| Visual infrastructure editor | Add, configure, remove and reposition up to 16 services; connect directed dependencies with explicit traffic fractions |
| Fault injection | Rehearse steady traffic, 3× traffic surges, service outages, dependency slowdowns, replica loss and composed multi-fault incidents |
| Interactive timeline | Play, pause, restart, scrub any simulated second and change playback speed |
| Service inspector | Inspect load, replicas, capacity, latency, utilization and connected dependencies |
| Telemetry | Switch between request success, latency and successful throughput charts |
| Impact assessment | Compare overall request success and peak latency against a steady-traffic baseline; identify capacity bottlenecks |
| Workspace persistence | Save the topology and up to 15 recent run summaries and 12 named project snapshots in SQLite, isolated by anonymous browser session |
| Reporting | Server-generated downloadable PDF, printable summary, full JSON report, risk and history CSV, topology JSON |
| API explorer | Interactive OpenAPI documentation and validated HTTP endpoints |

### Design a topology

The editor supports configurable service types, replicas, request capacity and base latency. Graph validation rejects cycles, duplicate links and dangling dependencies.

![Service configuration dialog](docs/screenshots/02-topology-editor.jpg)

### Run a traffic surge

The example below adds an Inventory API and a dependency from Order API, then simulates the traffic surge. Colors, charts and animated request flow are computed from API results, not pre-recorded dashboard data.

![Customized infrastructure topology and traffic surge results](docs/screenshots/03-traffic-surge.jpg)

### Inspect saved rehearsals

![Saved scenario results in the history table](docs/screenshots/04-run-history.jpg)

Screenshots are actual desktop browser captures from working versions of the MVP (v0.1–v0.7; historical screenshots show older interfaces). Numbers are illustrative modeled results.

## Quick start

**Prerequisites:** Python 3.12 recommended; Git optional. Node.js 22 (22.12+) and npm are required to build the product experience. The Python-only source fallback serves the engineering workspace.

Download or clone the repository, then open a terminal inside the project directory.

```bash
python -m venv .venv
# Linux/macOS
source .venv/bin/activate
# Windows PowerShell (instead of the line above)
# .\.venv\Scripts\Activate.ps1

npm ci
npm run build
python -m pip install -r requirements.txt
python -m uvicorn systemtwin.server:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000**. Workspace: **http://127.0.0.1:8000/workspace**. Interactive API docs: **http://127.0.0.1:8000/docs**.

No environment variables are mandatory. The application creates the SQLite database in `data/systemtwin.db` automatically.

### First rehearsal

1. Open the simulation lab; the default Commerce API topology includes a gateway, an order API, identity, Redis, PostgreSQL, an event queue and workers.
2. Select **Service outage** and **PostgreSQL**, leave incoming traffic at 220 requests per second, then run the rehearsal.
3. Scrub the timeline to 20 seconds. The default model reports 20% instantaneous request success while the database is unavailable. Its dependency impact travels upstream.
4. Try **Traffic surge**, inspect a bottleneck, increase a constrained service's capacity or replicas, and rerun.
5. Compare results in Run history or export the current report.

## API examples

The same backend powers the browser and the OpenAPI explorer.

```bash
curl https://systemtwin-lrls.onrender.com/api/health
curl https://systemtwin-lrls.onrender.com/api/template > topology.json
```

```python
import requests

base = "https://systemtwin-lrls.onrender.com"
with requests.Session() as session:
    topology = session.get(f"{base}/api/template").json()
    experiment = {"topology": topology, "scenario": "outage",
                  "target": "db", "traffic": 220, "duration": 60}
    response = session.post(f"{base}/api/simulate", json=experiment)
    response.raise_for_status()
    run = response.json()
    print(run["summary"])
    replay = session.get(f"{base}/api/runs/{run['id']}")
    replay.raise_for_status()
    report = session.post(f"{base}/api/report.pdf", json=experiment)
    report.raise_for_status()
    with open("systemtwin-report.pdf", "wb") as file:
        file.write(report.content)
```

Install `requests` separately for this optional example. Replaying a saved run is scoped to its original session.

## Architecture

```mermaid
flowchart LR
    A[Interactive browser UI] -->|JSON HTTP| B[FastAPI]
    B --> C[Pydantic validation]
    C --> D[Graph simulation engine]
    C --> G[Risk sweep & counterfactuals]
    G --> D
    D --> E[Timeline and baseline comparison]
    B <-->|Workspaces, snapshots and runs| F[(SQLite)]
    E --> B
    B -->|Computed JSON| A
```

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite, GSAP, ScrollTrigger, Framer Motion, Lenis, Three.js, React Three Fiber, WebGL/Canvas fallback, responsive custom CSS, self-hosted OFL fonts, accessible native controls |
| Reporting | ReportLab PDF, JSON and CSV evidence export |
| Backend | Python, FastAPI, Pydantic, Uvicorn |
| Modeling | Topological sorting, directed acyclic graphs, deterministic time stepping, capacity and failure propagation |
| Database | SQLite, parameterized SQL, session-scoped persistence |
| Testing / delivery | Python unittest, FastAPI TestClient, JavaScript syntax check, GitHub Actions, Docker, Render configuration |

### How the simulation works

At each simulated second, the model:

1. Computes incoming request load and the chosen fault's effect on service replicas or latency.
2. Traverses the dependency graph in topological order to forward locally admitted requests.
3. Computes capacity, utilization and local success for each service.
4. Traverses the graph in reverse to propagate dependency failure probability and estimated latency upstream.
5. Returns a timestamped set of node states, metrics, state transitions and whole-run summaries.

The same input produces the same output. See [model and architecture details](docs/ARCHITECTURE.md).

### Code: compose an incident from Python

The same API powers the visual composer and scriptable experiments. Use an imported or default topology and specify independent windows:

```python
from systemtwin.simulator import (
    SimulationRequest, default_topology, simulate
)

incident = SimulationRequest(
    topology=default_topology(),
    scenario="compound",
    traffic=220,
    duration=60,
    faults=[
        {"kind": "outage", "target": "db", "start": 9, "end": 35},
        {"kind": "surge", "target": None, "start": 20, "end": 45},
    ],
)
result = simulate(incident)
print(result["summary"])
print(result["frames"][20]["nodes"]["db"]["state"])
```

Service faults on the same component may not overlap; traffic surges affect the entire simulated system. The engine validates IDs, ranges and the directed acyclic graph.

### Code: risk sweep from a client

This executable example retrieves the default topology, runs the same risk analysis that powers the UI, and prints the highest-impact dependencies. It uses only Python's standard library.

```python
import json
from urllib.request import Request, urlopen

base = "https://systemtwin-lrls.onrender.com"
# For local development, change base to "http://127.0.0.1:8000".
with urlopen(base + "/api/template") as response:
    topology = json.load(response)

payload = {
    "topology": topology, "scenario": "baseline",
    "traffic": 220, "duration": 60,
}
request = Request(
    base + "/api/risk",
    data=json.dumps(payload).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urlopen(request) as response:
    risk = json.load(response)

for row in risk["rows"][:3]:
    print(row["name"], row["loss_pp"], "percentage points",
          "affected:", row["blast_radius"])
```

### Code: how the actual backend ranks impact

The core scan in [experiments.py](systemtwin/experiments.py) reuses the deterministic simulator, rather than assigning an arbitrary risk score:

```python
baseline = simulate(req.model_copy(
    update={"scenario": "baseline", "target": None, "faults": []}
))
for component in req.topology.services:
    outage = simulate(req.model_copy(
        update={"scenario": "outage", "target": component.id, "faults": []}
    ))
    # Compare each component's independent outage to the same baseline.
    loss_pp = round(
        baseline["summary"]["availability"]
        - outage["summary"]["availability"], 2
    )
```

The full implementation also evaluates changes in service states and success rates at every modeled second. The request is bounded to 16 components and 120 simulated seconds. Loss is measured in percentage points, not outage probability.

### API

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Engine health |
| GET | `/api/scenarios` | Scenario metadata |
| GET | `/api/template` | Default service graph |
| GET | `/api/templates` | Three validated architecture templates |
| POST | `/api/compare` | Modeled capacity-strategy comparison |
| POST | `/api/risk` | Rank independent dependency outages |
| GET | `/api/projects` | List session-owned topology snapshots |
| POST | `/api/projects` | Save a named topology snapshot |
| DELETE | `/api/projects/{project_id}` | Delete one session-owned snapshot |
| GET | `/api/workspace` | Saved topology and run summaries |
| PUT | `/api/workspace` | Validate and persist a topology |
| POST | `/api/simulate` | Run simulation and calculate baseline comparison |
| DELETE | `/api/runs` | Clear current session's history |
| GET | `/docs` | OpenAPI explorer |

Example, after starting the server:

```bash
curl -c cookies.txt http://localhost:8000/api/workspace
curl http://localhost:8000/api/health
```

See [API guide](docs/API.md) for a complete simulation request. Use `?record=false` to preview without saving a run summary.

## Tests

```bash
npm ci
npm run check
npm run build
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
```

The automated suite includes 40 simulator, counterfactual, template, API, account, trace and routing tests (39 local, plus PostgreSQL integration in CI). It covers deterministic baseline behavior, surge saturation, outages and recovery, slowdown, replica loss, capacity adjustments, graph validation, persistence, session isolation, history deletion, preview runs, risk sweep reproducibility, snapshot isolation, compound timeline recovery, input conflicts and baseline series. A GitHub Actions workflow runs the suite on pushes and pull requests.

## Deploy

### Docker

```bash
docker compose up --build
```

Open http://localhost:8000. The named Docker volume persists the database; do not remove the volume if you want to keep rehearsal history.

### Render

1. Push the project contents to your own GitHub repository.
2. In Render, create a **Blueprint** and connect that repository. This project includes a `render.yaml` that builds the Docker image and checks `/api/health`.
3. Review hosting costs and confirm the deployment. Render plan availability may change. Auto-deployment is configured to require passing CI checks.
4. Open the generated HTTPS URL and verify the API health endpoint and a rehearsal.

The included starter configuration uses an ephemeral filesystem; SQLite history may disappear on a redeploy or restart. For durable production storage, configure persistent hosting storage or migrate to PostgreSQL. Public deployment is not required for local development.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `SYSTEMTWIN_DB` | `data/systemtwin.db` | SQLite path |
| `SYSTEMTWIN_SECURE_COOKIE` | unset | Set to `1` behind HTTPS termination |
| `PORT` | 8000 | Container/development server port |

## Project structure

```text
SystemTwin/
├── systemtwin/
│   ├── simulator.py         # Modeling and graph validation
│   ├── server.py            # FastAPI and SQLite
│   ├── experiments.py       # Templates, risk and counterfactuals
│   ├── dev.py               # Local development launcher
│   └── static/              # Interactive browser interface
├── tests/                   # Model and API test suite
├── docs/
│   ├── screenshots/         # Actual application captures
│   ├── ARCHITECTURE.md
│   ├── API.md
│   └── ROADMAP.md
├── .github/workflows/ci.yml
├── Dockerfile
├── docker-compose.yml
├── render.yaml
├── requirements.txt
└── README.md
```

## Important limitations

The MVP is a simplified deterministic simulator: it does not import live cloud infrastructure, use actual production traces, model all distributed-system behaviors, predict real SLAs or provide real cloud prices. Cost values are fixed illustrative rates. The application has anonymous session-based workspaces rather than full authentication, is not ready for multi-tenant production, and has not been benchmarked against production traffic.

See [security notes](SECURITY.md) and [product roadmap](docs/ROADMAP.md) for the next development steps.

## Author

**Muskan Sondhiya** · [GitHub](https://github.com/Muskan136)

License and public-source distribution terms are not yet selected by the project owner.
