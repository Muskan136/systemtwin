# Product roadmap

SystemTwin is an initial resilience rehearsal product. The v0.4 MVP includes incident composition, directional graph tracing, baseline telemetry, three themes, dependency risk scans, named session snapshots, and printable reports. Later phases below are planned capabilities, not implemented features.

| Phase | Goal | Candidate features |
| --- | --- | --- |
| MVP (implemented) | Interactive, reproducible resilience lab | Topology editor, deterministic fault scenarios, modeled metrics, baseline comparison, persistence, report export |
| 1 — real-system import | Connect a model to real architecture | Read-only OpenTelemetry/Prometheus imports, Kubernetes or Terraform inventory, durable topology versioning, calibration against historical metrics |
| 2 — dependable experiments | Improve simulation fidelity | Discrete-event queues, traffic distributions, correlated failures, retries, deeper SLO/error-budget analysis, advanced capacity search, documented validation benchmarks |
| 3 — collaboration | Convert demo into a product | Account authentication, organization workspaces, RBAC, PostgreSQL, sharing, audit logs, asynchronous compute, automated testing pipeline integration |
| 4 — intelligent recommendations | Explain and optimize changes | Evidence-backed optimization suggestions, explainable anomaly detection, optional LLM-assisted incident reports, human approval for any external changes |

Potential users include small platform teams, SREs, architecture reviewers and engineering educators. Validate the problem through interviews before commercializing. Focus first on one workflow: rehearse a dependency outage and identify the most effective mitigation. Track time to first useful experiment, reproducibility, and agreement with controlled observations.
