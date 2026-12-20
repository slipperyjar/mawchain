#!/usr/bin/env python3
"""Telegram Bot API stand-in for the P04 rehearsal: accepts sendMessage and appends each message
to /data/messages.jsonl, so run.sh can check that an alert arrived and how fast."""

from __future__ import annotations

import json
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

LOG = "/data/messages.jsonl"
PATH_RE = re.compile(r"^/bot[^/]+/(sendMessage|getMe)$")


class Handler(BaseHTTPRequestHandler):
    def _reply(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:  # noqa: N802 (http.server API)
        m = PATH_RE.match(self.path)
        if not m:
            self._reply(404, {"ok": False, "error_code": 404, "description": "Not Found"})
            return
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        if "json" in (self.headers.get("Content-Type") or ""):
            params = json.loads(raw or "{}")
        else:
            params = {k: v[0] for k, v in parse_qs(raw).items()}
        now = int(time.time())
        if m.group(1) == "getMe":
            self._reply(200, {"ok": True, "result": {"id": 1, "is_bot": True, "first_name": "mock"}})
            return
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps({"ts": now, "chat_id": params.get("chat_id"), "text": params.get("text", "")}) + "\n")
        chat = {"id": int(params.get("chat_id") or 0), "type": "group", "title": "mock"}
        self._reply(200, {"ok": True, "result": {"message_id": now, "date": now, "chat": chat, "text": params.get("text", "")}})

    def log_message(self, fmt: str, *args) -> None:
        print(f"{self.address_string()} {fmt % args}", flush=True)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
