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

Scenario values: `baseline`, `surge`, `outage`, `slowdown`, `capacity`. Fault scenarios require an existing target service. Input validation errors return HTTP 422.
