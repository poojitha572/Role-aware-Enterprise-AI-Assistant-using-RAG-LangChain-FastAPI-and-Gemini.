"""Exercise the copied app with disposable data and no external API calls."""
import http.cookiejar
import json
import os
import socket
import sqlite3
from contextlib import closing
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]


def call(route, data=None, persona=None, method=None):
    headers = {"Content-Type": "application/json"}
    if persona:
        headers["X-View-As"] = persona
    body = json.dumps(data).encode() if data is not None else None
    request = urllib.request.Request(f"http://127.0.0.1:{port}" + route, body, headers, method=method)
    with client.open(request, timeout=60) as response:
        return json.load(response)


with tempfile.TemporaryDirectory() as folder:
    env = dict(os.environ, PORT=str(port), DATA_DIR=folder, GEMINI_API_KEY="", SECURE_COOKIES="false")
    proc = subprocess.Popen(["node", "server.js"], cwd=Path(__file__).parent, env=env)
    try:
        for _ in range(160):
            if proc.poll() is not None:
                raise RuntimeError("Server exited")
            try:
                if call("/healthz")["ok"]:
                    break
            except OSError:
                time.sleep(0.25)
        else:
            raise TimeoutError("Server startup")
        call("/api/auth/register", dict(name="Admin", email="admin@example.org", password="test-only"))
        org = call("/api/orgs", dict(name="Example", sample=True))["orgId"]
        base = "/api/o/" + org
        member = call(base + "/members", dict(name="Sample", email="member@example.org", dept="HR"))["id"]
        result = call(base + "/ask", dict(q="working hours"))
        assert "Employee Handbook" in result["sources"] and "9:30" in result["answer"], result
        call(base + "/docs", dict(title="Private", dept="HR", content="quartzmarker", access="EXECUTIVE"))
        query = dict(q="quartzmarker")
        assert call(base + "/ask", query)["sources"] == ["Private"]
        assert call(base + "/ask", query, member)["sources"] == []
        assert len(call(base + "/chats", persona=member)) == 1
        assert len(call(base + "/chats")) == 2
        assert sum(row["action"] == "ASK" for row in call(base + "/audit")) == 3
        print("Passed: search, sources, permissions, history and audit")
        other = call("/api/orgs", dict(name="Second workspace"))["orgId"]
        route = "/api/o/" + other
        doc = call(route + "/docs", dict(title="Pet policy", dept="HR", content="Canines are permitted inside the office.", access="COMPANY"))
        paraphrase = dict(q="May I bring my dog to work?")
        result = call(route + "/ask", paraphrase)
        assert result["sources"] == ["Pet policy"] and "Canines" in result["answer"], result
        call(route + "/docs/" + doc["id"], {}, method="DELETE")
        assert call(route + "/ask", paraphrase)["sources"] == []
        client_db = chromadb.PersistentClient(path=str(Path(folder) / "chroma"))
        all_meta = [m for c in client_db.list_collections()
                    for m in (c.get(include=["metadatas"]).get("metadatas") or [])]
        assert doc["id"] not in [m.get("doc_id") for m in all_meta]
        print("Passed: semantic retrieval, persisted vectors and deletion")
    finally:
        proc.terminate()
        proc.wait()

