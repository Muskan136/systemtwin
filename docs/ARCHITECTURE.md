# Architecture and modeling

## Boundaries

The browser requests a bounded graph simulation from FastAPI. FastAPI validates the input using Pydantic, invokes the pure deterministic engine, compares baseline metrics, and saves a summary in SQLite when requested. The static frontend is served by FastAPI, so browser requests are same-origin and do not need an external API key. The UI animates previously computed per-second frames, not actual live infrastructure.

## Model details

The graph is directed and acyclic. Source → dependency means the source forwards a specified fraction of locally admitted requests. A topological sort ensures all predecessor traffic is accumulated first.

For each node with demand D, per-replica capacity c, replica count R and slowdown factor S:

- Effective capacity = R × c / S^0.6.
- Local admission = min(1, effective capacity / demand), or zero for an injected outage.
- Utilization = demand / effective capacity (undefined during an outage).
- Local latency = base latency × S × (1 + 2.5 × min(utilization, 3)^2), capped at a modeled maximum. Injected outages use an illustrative timeout.
- For each outgoing link with traffic fraction f and dependency success p, upstream success is multiplied by (1 − f × (1 − p)).
- Estimated latency adds the largest fraction-weighted dependency latency.

Demand is propagated downstream, success and latency upstream. Whole-run success is total successful requests divided by offered requests. Summary latency is the largest modeled entry-node latency across the run. The rules for state transitions are documented in the simulator source.

This is a simplified, discrete-time model. The dependency probability calculation assumes independent failures and the latency aggregation is heuristic. It does not simulate queues, retries, load balancer behavior, network partitions, asynchronous acknowledgements, correlated outages, or tail-latency distributions. A queue is treated as an ordinary dependency. The 60-second timeline includes both endpoints as sampled frames; it is an approximation, not an exact event accounting system.

## Data

SQLite holds two tables: workspaces, keyed by a hashed random session identifier, and runs, scoped by workspace. The last 15 explicit runs are retained; previews are not stored. Topology JSON is saved on edits. The session cookie is HTTP-only, SameSite=Lax and secure when configured on HTTPS.

## Engineering decisions

- Python and FastAPI let the model remain independently testable.
- Canvas renders graph edges and chart paths, while service nodes and controls are native DOM elements.
- Pydantic bounds topology size, replica capacity, traffic and duration.
- Deterministic simulation makes regression tests reproducible.
- Same-origin delivery simplifies local setup and deployment.

## Future scalability

Move persistence to PostgreSQL, add account and organization roles, introduce queue workers for large simulations, import authorized infrastructure telemetry, then calibrate assumptions with trace replay and controlled experiments.
