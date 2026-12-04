#!/usr/bin/env python3
"""
pattern_server.py - lets The Word run the reasoning engine (python/pattern_team.py) on a computer
or cloud machine you control, for phones that can't or shouldn't download Python.

Run it:
    python3 tools/pattern_server.py --token YOUR-SECRET            (this computer only)
    python3 tools/pattern_server.py --token YOUR-SECRET --host 0.0.0.0 --port 8765   (your network)

Then in The Word: Permissions & controls -> Reasoning engine -> server address
(e.g. http://192.168.1.20:8765) and the same token.

What it does: The Word sends one command (like `decide "Should I walk?"`) plus its three small
files (experiences, memory, spatial facts). The server runs the command in a fresh temporary
folder, sends back the answer and the updated files, and keeps nothing.

Security: every request must carry the token. Use a long random one. If the server is reachable
from the internet, put it behind HTTPS (for example a reverse proxy or a tunnel); plain HTTP sends
your experiences unencrypted. Standard library only.
"""
import argparse
import hmac
import importlib.util
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.join(HERE, "..", "python", "pattern_team.py")
MAX_BODY = 512 * 1024
ALLOWED_COMMANDS = {"decide", "record", "train", "guide", "team", "experiences", "seq", "space"}


def load_engine(path=ENGINE):
    spec = importlib.util.spec_from_file_location("pattern_team", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def make_handler(engine, token, origins):
    class Handler(BaseHTTPRequestHandler):
        server_version = "TheWordPattern/1"

        def _cors(self):
            origin = self.headers.get("Origin", "")
            if origin and (origin in origins or "*" in origins):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Word-Token")
                self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")

        def _send(self, code, payload):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self):
            given = self.headers.get("X-Word-Token", "")
            return bool(token) and hmac.compare_digest(given.encode(), token.encode())

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            if self.path.rstrip("/") == "/health":
                if not self._authorized():
                    return self._send(401, {"error": "Wrong or missing token."})
                return self._send(200, {"ok": True, "engine": "pattern_team"})
            self._send(404, {"error": "Not found."})

        def do_POST(self):
            if self.path.rstrip("/") != "/run":
                return self._send(404, {"error": "Not found."})
            if not self._authorized():
                return self._send(401, {"error": "Wrong or missing token."})
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                return self._send(413, {"error": "Request is empty or too large."})
            try:
                data = json.loads(self.rfile.read(length))
                args = [str(a) for a in data.get("args", [])]
                files = {str(k): str(v) for k, v in (data.get("files") or {}).items()}
            except (ValueError, AttributeError):
                return self._send(400, {"error": "Send JSON: {\"args\": [...], \"files\": {...}}"})
            if not args or args[0] not in ALLOWED_COMMANDS:
                return self._send(400, {"error": "Unknown command."})
            output, new_files = engine.run_for_app(args, files)
            self._send(200, {"output": output, "files": new_files})

        def log_message(self, fmt, *args):         # never log request bodies (they hold experiences)
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    return Handler


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--token", default=os.environ.get("WORD_PATTERN_TOKEN"),
                   help="shared secret the app must send (or set WORD_PATTERN_TOKEN)")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--origin", action="append", default=["https://localhost", "capacitor://localhost", "http://localhost"],
                   help="web origins allowed to call the server (The Word app's are included)")
    a = p.parse_args(argv)
    if not a.token or len(a.token) < 12:
        sys.exit("Give a token of at least 12 characters: --token ... (or set WORD_PATTERN_TOKEN).")
    engine = load_engine()
    server = ThreadingHTTPServer((a.host, a.port), make_handler(engine, a.token, set(a.origin)))
    print(f"The Word reasoning server on http://{a.host}:{a.port}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
