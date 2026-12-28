"""Development launcher compatible with the local preview runner."""
import argparse
import os
import uvicorn

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=int(os.getenv("PORT", "8000")))
    p.add_argument("--strictPort", action="store_true", help="Compatibility option; Uvicorn always binds the requested port.")
    a = p.parse_args()
    uvicorn.run("systemtwin.server:app", host=a.host, port=a.port)
