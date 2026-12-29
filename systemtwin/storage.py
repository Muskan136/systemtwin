"""Database compatibility layer; SQLite for local/demo, PostgreSQL for deployments."""
from contextlib import contextmanager
import sqlite3
from pathlib import Path

DDL = """
CREATE TABLE IF NOT EXISTS workspaces(
 id TEXT PRIMARY KEY, topology TEXT NOT NULL, created DOUBLE PRECISION NOT NULL, updated DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS runs(
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 created DOUBLE PRECISION NOT NULL, scenario TEXT NOT NULL, target TEXT, traffic INTEGER NOT NULL,
 summary TEXT NOT NULL, topology TEXT NOT NULL, request_json TEXT);
CREATE TABLE IF NOT EXISTS projects(
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL, topology TEXT NOT NULL, created DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS projects_workspace ON projects(workspace_id, created DESC);
CREATE INDEX IF NOT EXISTS runs_workspace ON runs(workspace_id, created DESC);
CREATE TABLE IF NOT EXISTS accounts(
 id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 workspace_id TEXT UNIQUE NOT NULL REFERENCES workspaces(id), created DOUBLE PRECISION NOT NULL);
CREATE TABLE IF NOT EXISTS auth_sessions(
 token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 expires DOUBLE PRECISION NOT NULL);
CREATE INDEX IF NOT EXISTS auth_expiry ON auth_sessions(expires);
CREATE TABLE IF NOT EXISTS auth_attempts(
 subject TEXT PRIMARY KEY, window_start DOUBLE PRECISION NOT NULL, attempts INTEGER NOT NULL);
"""

class PgConnection:
    def __init__(self, connection):
        self.raw = connection
    def execute(self, statement, params=()):
        return self.raw.execute(statement.replace("?", "%s"), params)

@contextmanager
def connect(path: Path, database_url: str = ""):
    if database_url:
        import psycopg
        from psycopg.rows import dict_row
        # Never silently fall back if PostgreSQL is configured but unavailable.
        with psycopg.connect(database_url, row_factory=dict_row, connect_timeout=5) as raw:
            c = PgConnection(raw)
            c.execute("SELECT pg_advisory_xact_lock(816287452)")
            for statement in DDL.split(";"):
                if statement.strip():
                    c.execute(statement)
            c.execute("ALTER TABLE runs ADD COLUMN IF NOT EXISTS request_json TEXT")
            raw.commit()
            yield c
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(path, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(DDL)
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
