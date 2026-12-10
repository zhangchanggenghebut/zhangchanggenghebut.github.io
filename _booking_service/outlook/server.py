"""Single-instance HTTPS-proxied booking service for a small instrument lab."""

import fcntl
import ipaddress
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from authorize import OutlookAuth
from booking import BookingService
from devices import DEVICE_IDS, configured_devices
from graph_client import GraphClient

ROUTE = "/v1/bookings"


def load_mapping(path):
    def unique_keys(pairs):
        mapping = dict(pairs)
        if len(mapping) != len(pairs):
            raise ValueError("Duplicate equipment key in the calendar map.")
        return mapping

    devices = configured_devices()
    mapping = json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    if (not isinstance(mapping, dict) or set(mapping) != set(devices)
            or any(not isinstance(v, str) or not v.strip() for v in mapping.values())
            or len(set(mapping.values())) != len(devices)):
        raise ValueError("Map every configured instrument to a distinct Outlook calendar ID.")
    return mapping


def build_service():
    mapping = load_mapping(os.environ["OUTLOOK_CALENDAR_MAP"])
    auth = OutlookAuth.from_env()
    secret, admin_pin = os.environ["BOOKING_SECRET"], os.environ["BOOKING_ADMIN"]
    if len(secret) < 16 or len(admin_pin) != 4 or not admin_pin.isascii() or not admin_pin.isdecimal():
        raise ValueError("Invalid booking secret or administrator code.")
    return BookingService(os.environ["BOOKING_DB"], GraphClient(auth.access_token, mapping),
                          mapping, secret, admin_pin, readonly=os.getenv("BOOKING_READ_ONLY", "true") != "false")


def make_server(address, service, allowed_origin, *, trust_proxy=False):
    class Handler(BaseHTTPRequestHandler):
        # Paths, query strings, submitted personal information and PINs stay out of logs.
        def log_message(self, *_args):
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(15)

        def reply(self, status, payload=None):
            data = b"" if payload is None else json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Vary", "Origin")
            if self.headers.get("Origin") == allowed_origin:
                self.send_header("Access-Control-Allow-Origin", allowed_origin)
                self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if data:
                self.wfile.write(data)

        def accepts(self):
            if self.path != ROUTE:
                self.reply(404, {"error": "未找到接口。"})
                return False
            # Same-origin POST requests from browsers also include Origin.
            if self.headers.get("Origin") != allowed_origin:
                self.reply(403, {"error": "请求来源无效。"})
                return False
            return True

        def do_OPTIONS(self):
            if self.accepts():
                self.reply(204)

        def do_POST(self):
            if not self.accepts():
                return
            if self.headers.get_content_type() != "application/json":
                return self.reply(415, {"error": "请求格式错误。"})
            try:
                length = int(self.headers.get("Content-Length", ""))
                if length <= 0 or length > 10000:
                    return self.reply(413, {"error": "内容过长。"})
                data = json.loads(self.rfile.read(length))
                caller = self.client_address[0]
                if trust_proxy:
                    # Only enable behind a loopback proxy that overwrites X-Real-IP.
                    caller = str(ipaddress.ip_address(self.headers.get("X-Real-IP", "")))
            except (ValueError, RecursionError, TimeoutError):
                return self.reply(400, {"error": "请求格式错误。"})
            try:
                status, body = service.handle(data, caller)
            except Exception:
                status, body = 503, {"error": "服务暂时不可用，请重试。"}
            self.reply(status, body)

    return ThreadingHTTPServer(address, Handler)


def run():
    os.umask(0o077)
    origin = os.environ["BOOKING_ORIGIN"]
    parts = urlsplit(origin)
    if parts.scheme != "https" or not parts.hostname or origin != "https://" + parts.netloc or parts.username:
        raise ValueError("BOOKING_ORIGIN must be the exact HTTPS site origin, without a trailing slash.")
    db = Path(os.environ["BOOKING_DB"])
    if not db.is_absolute() or not db.parent.is_dir() or db.parent.stat().st_mode & 0o077:
        raise ValueError("Place BOOKING_DB in an absolute private directory (mode 0700).")
    # One process owns the local booking ledger and the replay worker.
    with open(str(db) + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        service = build_service()
        with make_server(("127.0.0.1", int(os.getenv("BOOKING_PORT", "8081"))), service, origin,
                         trust_proxy=os.getenv("BOOKING_TRUST_PROXY") == "true") as server:
            stop = threading.Event()

            def retry_pending():
                while not stop.wait(30):
                    try:
                        service.reconcile()
                    except Exception:
                        print("Pending Outlook operations will be retried.", file=sys.stderr)

            worker = threading.Thread(target=retry_pending, daemon=True)
            worker.start()
            try:
                server.serve_forever()
            finally:
                stop.set()
                worker.join(timeout=10)


if __name__ == "__main__":
    run()
