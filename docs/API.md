# API quick reference

Start the server and open /docs for the complete schema and interactive requests.

## Simulate an outage

Python example (run from the project directory with the server running):

```python
import json
from urllib.request import Request, build_opener, HTTPCookieProcessor
from http.cookiejar import CookieJar

base = "http://127.0.0.1:8000"
client = build_opener(HTTPCookieProcessor(CookieJar()))
workspace = json.load(client.open(base + "/api/workspace"))
payload = {
    "topology": workspace["topology"],
    "scenario": "outage",
    "target": "db",
    "traffic": 220,
    "duration": 60,
}
request = Request(
    base + "/api/simulate",
    data=json.dumps(payload).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
result = json.load(client.open(request))
print(result["summary"])
print(result["frames"][20]["nodes"]["db"])
```

The API returns every frame, state-change events, a summary and a steady-traffic baseline. Set `record=false` on the simulation URL to avoid saving run history. A topology contains a name, entry service, service objects with unique IDs, and edges with source, target and fraction. Consult the OpenAPI schema for the exact ranges.

Scenario values: `baseline`, `surge`, `outage`, `slowdown`, `capacity`, `compound`. Fault scenarios require an existing target service. Input validation errors return HTTP 422.


## Dependency risk and project snapshots

- `POST /api/risk`: same validated payload as simulation. The submitted scenario is replaced by a baseline and independent outage for each service. Returns baseline summary, sorted rows with `loss_pp`, `blast_radius`, `affected`, `extra_failed_requests`, and `worst_availability`. Loss is not an outage probability.
- `POST /api/compare`: same payload, ranked alternative replica configurations.
- `GET /api/projects`: lists the current browser session's named snapshots.
- `POST /api/projects`: body `{"topology": {...}}`; topology contains the project name. Returns an ID, HTTP 201. Limit of 12 snapshots per session.
- `DELETE /api/projects/{project_id}`: deletes a snapshot owned by the current session, otherwise HTTP 404.

Use the same cookie jar to access saved projects. Render's free SQLite filesystem may reset on restart or deployment; export topology JSON for backups.


## Composed incident (v0.4)

Submit `scenario: "compound"` and a `faults` array of up to five objects: `{"kind":"outage","target":"db","start":9,"end":35}`. Supported kinds: outage, slowdown, capacity, surge. A surge requires a null target. Windows use integer seconds (start inclusive, end exclusive), must fit inside duration, and cannot overlap on the same target. Distinct targets can overlap.

`POST /api/simulate` returns `baseline_series` with baseline availability, latency and throughput at every second in addition to the baseline summary and detailed outcome frames. The same compound input can be used with `/api/compare`. Risk scanning always sweeps isolated outages.


## v0.7 Trace intelligence and account routes

- GET `/api/traces/sample`: synthetic OTLP JSON sample.
- POST `/api/traces/import`: bounded OTLP JSON resourceSpans/scopeSpans payload; returns topology, span counts, p50/p95, errors, missing parents, model assumptions. Does not persist source spans.
- GET `/api/account`: returns account availability, current username, and configured storage.
- POST `/api/account/register`: username (3–32 characters) and password (12–128 characters). Copies guest draft, creates account, sets a session cookie.
- POST `/api/account/login`: same credentials; sets session cookie.
- POST `/api/account/logout`: revokes current session cookie.

Accounts must be enabled by configuring PostgreSQL (or explicit local test mode). The existing guest and simulation APIs are unchanged.
