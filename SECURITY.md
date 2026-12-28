# Security and deployment notes

SystemTwin is a sandbox MVP. It never executes faults against real infrastructure or requires API tokens. Do not enter confidential production topology information in an untrusted deployment.

Implemented: bounded input models, DAG validation, parameterized SQLite queries, random anonymous workspace identifiers stored as hashes, HTTP-only SameSite cookies, same-origin UI, selected response security headers, and local non-root Docker runtime.

Before an Internet-facing production launch, implement proper authentication/authorization, organization tenancy, secure secret storage, CSRF defenses as appropriate for the chosen auth flow, rate limiting, input/body limits at the reverse proxy, resource quotas, monitoring, backups, retention/deletion policy, dependency and application security scans, and privacy review. Review secure-cookie behavior behind reverse proxies. The MVP's browser session is not a production authentication system.

If you find a vulnerability, contact the repository owner privately rather than posting exploit details publicly.
