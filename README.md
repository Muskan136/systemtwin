# SystemTwin

**Rehearse infrastructure failures before they happen.**

SystemTwin is an interactive infrastructure resilience lab for designing service dependency graphs, injecting faults, and comparing modeled system performance before making architecture decisions. The first release uses a real FastAPI simulation engine, a persistent SQLite workspace, and a responsive interactive dashboard.

> **Status:** Working MVP · deterministic simulation, not a connected production digital twin. No API key or cloud account required to run locally.

![SystemTwin v0.2 ML inference dashboard under a traffic surge](docs/screenshots/07-ml-dashboard.jpg)

## Why SystemTwin?

A change to one service can have consequences across an entire application. SystemTwin turns abstract architecture diagrams into executable, inspectable scenarios. It helps developers, students, SREs and platform engineers understand which dependencies are fragile and which capacity changes are worth testing.

## New in v0.2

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
| Fault injection | Rehearse steady traffic, 3× traffic surges, service outages, dependency slowdowns and replica loss |
| Interactive timeline | Play, pause, restart, scrub any simulated second and change playback speed |
| Service inspector | Inspect load, replicas, capacity, latency, utilization and connected dependencies |
| Telemetry | Switch between request success, latency and successful throughput charts |
| Impact assessment | Compare overall request success and peak latency against a steady-traffic baseline; identify capacity bottlenecks |
| Workspace persistence | Save the topology and up to 15 recent run summaries in SQLite, isolated by anonymous browser session |
| Reporting | Export a JSON report with the topology, every simulated frame, events and baseline comparison |
| API explorer | Interactive OpenAPI documentation and validated HTTP endpoints |

### Design a topology

The editor supports configurable service types, replicas, request capacity and base latency. Graph validation rejects cycles, duplicate links and dangling dependencies.

![Service configuration dialog](docs/screenshots/02-topology-editor.jpg)

### Run a traffic surge

The example below adds an Inventory API and a dependency from Order API, then simulates the traffic surge. Colors, charts and animated request flow are computed from API results, not pre-recorded dashboard data.

![Customized infrastructure topology and traffic surge results](docs/screenshots/03-traffic-surge.jpg)

### Inspect saved rehearsals

![Saved scenario results in the history table](docs/screenshots/04-run-history.jpg)

Screenshots are actual desktop browser captures from the working MVP (v0.1 and v0.2). Numbers are illustrative modeled results.

## Quick start

**Prerequisites:** Python 3.12 recommended; Git optional. Node is only needed for the optional development launcher and JavaScript syntax check.

Download or clone the repository, then open a terminal inside the project directory.

```bash
python -m venv .venv
# Linux/macOS
source .venv/bin/activate
# Windows PowerShell (instead of the line above)
# .\.venv\Scripts\Activate.ps1

python -m pip install -r requirements.txt
python -m uvicorn systemtwin.server:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000**. Interactive API docs: **http://127.0.0.1:8000/docs**.

No environment variables are mandatory. The application creates the SQLite database in `data/systemtwin.db` automatically.

### First rehearsal

1. Open the simulation lab; the default Commerce API topology includes a gateway, an order API, identity, Redis, PostgreSQL, an event queue and workers.
2. Select **Service outage** and **PostgreSQL**, leave incoming traffic at 220 requests per second, then run the rehearsal.
3. Scrub the timeline to 20 seconds. The default model reports 20% instantaneous request success while the database is unavailable. Its dependency impact travels upstream.
4. Try **Traffic surge**, inspect a bottleneck, increase a constrained service's capacity or replicas, and rerun.
5. Compare results in Run history or export the current report.

## Architecture

```mermaid
flowchart LR
    A[Interactive browser UI] -->|JSON HTTP| B[FastAPI]
    B --> C[Pydantic validation]
    C --> D[Graph simulation engine]
    D --> E[Timeline and baseline comparison]
    B <-->|Workspace and run summaries| F[(SQLite)]
    E --> B
    B -->|Computed JSON| A
```

| Layer | Technology |
| --- | --- |
| Frontend | Semantic HTML, modern responsive CSS, JavaScript, Canvas 2D, accessible native dialogs |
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

### API

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Engine health |
| GET | `/api/scenarios` | Scenario metadata |
| GET | `/api/template` | Default service graph |
| GET | `/api/templates` | Three validated architecture templates |
| POST | `/api/compare` | Modeled capacity-strategy comparison |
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
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
node --check systemtwin/static/app.js
```

The automated suite includes 21 simulator, counterfactual, template and API tests. It covers deterministic baseline behavior, surge saturation, outages and recovery, slowdown, replica loss, capacity adjustments, graph validation, persistence, session isolation, history deletion and preview runs. A GitHub Actions workflow runs the suite on pushes and pull requests.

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
