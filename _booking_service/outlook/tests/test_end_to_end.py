"""Exercise the production HTTP and Graph adapters without contacting a mailbox."""

import concurrent.futures
import http.client
import io
import json
import re
import sys
import tempfile
import threading
import unittest
from datetime import date, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from booking import BookingService
from graph_client import GraphClient, MARKER
from server import make_server


ORIGIN = "https://zhangchanggenghebut.github.io"
DEVICES = ("weak-field", "sps", "evico", "rotating", "nanomoke", "vibrometer", "ppms")
CALENDARS = {d: f"test/{d}+calendar=" for d in DEVICES}
DUMMY_TOKEN = "offline-test-only"


class GraphMailbox:
    """Emulates the small Graph HTTP surface we use, behind the real adapter."""
    def __init__(self, calendars):
        self.events = {cal: {} for cal in calendars}
        self.lock = threading.Lock()
        self.drop_next_post_response = False
        self.post_count = 0

    def open(self, request, timeout):
        url = urlsplit(request.full_url)
        if (url.scheme, url.netloc) != ("https", "graph.microsoft.com"):
            raise AssertionError("unexpected Graph request target")
        if request.get_header("Authorization") != f"Bearer {DUMMY_TOKEN}":
            raise AssertionError("missing test bearer")
        prefix = "/v1.0/me/calendars/"
        if not url.path.startswith(prefix):
            raise AssertionError("out-of-scope calendar access")
        calendar, resource, *tail = [unquote(part) for part in url.path[len(prefix):].split("/")]
        with self.lock:
            events = self.events[calendar]
            method = request.get_method()
            if method == "GET" and resource == "calendarView":
                # A Graph calendarView expands recurring events. These fixtures are
                # single appointments. The adapter clips them to its requested window.
                params = parse_qs(url.query)
                assert params["startDateTime"] and params["endDateTime"]
                assert MARKER in params["$expand"][0]
                result = {"value": list(events.values())}
            elif method == "GET" and resource == "events" and not tail:
                match = re.search(r"startswith\(ep/value,\s*'([0-9a-f-]+)\|'\)", parse_qs(url.query)["$filter"][0])
                if not match:
                    raise AssertionError("expected a booking marker query")
                prefix = match.group(1) + "|"
                result = {"value": [
                    {"id": event["id"]} for event in events.values()
                    if any(p["id"] == MARKER and p["value"].startswith(prefix)
                           for p in event.get("singleValueExtendedProperties", []))
                ]}
            elif method == "POST" and resource == "events" and not tail:
                body = json.loads(request.data)
                event_id = "event/" + str(uuid4()) + "="
                transaction = body["transactionId"]
                previous = next((e for e in events.values()
                                 if e.get("transactionId") == transaction), None)
                if previous:
                    result = previous
                else:
                    self.post_count += 1
                    result = events[event_id] = {**body, "id": event_id}
                if self.drop_next_post_response:
                    self.drop_next_post_response = False
                    raise URLError("test: response lost after Outlook saved the event")
            elif resource == "events" and len(tail) == 1 and method in ("PATCH", "DELETE"):
                event_id = tail[0]
                if event_id not in events:
                    raise HTTPError(request.full_url, 404, "Not Found", {}, None)
                if method == "DELETE":
                    del events[event_id]
                    return io.BytesIO(b"")
                events[event_id].update(json.loads(request.data))
                result = events[event_id]
            else:
                raise AssertionError(f"unexpected Graph operation {method} {resource}")
            return io.BytesIO(json.dumps(result).encode())

    def add_block(self, device, day):
        with self.lock:
            self.events[CALENDARS[device]]["blocked"] = {
                "id": "blocked", "subject": "private meeting subject",
                "start": {"dateTime": f"{day}T14:00:00", "timeZone": "China Standard Time"},
                "end": {"dateTime": f"{day}T15:00:00", "timeZone": "China Standard Time"},
                "showAs": "busy",
            }


class OutlookBookingEndToEnd(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = str(Path(tmp.name) / "booking.sqlite")
        self.graph = GraphClient(lambda: DUMMY_TOKEN, CALENDARS)
        self.mailbox = GraphMailbox(CALENDARS.values())
        self.graph._opener = self.mailbox
        self.service = self.new_service()
        self.server = make_server(("127.0.0.1", 0), self.service, ORIGIN)
        self.thread = threading.Thread(target=self.server.serve_forever,
                                       kwargs={"poll_interval": 0.02}, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop_server)
        self.day = (date.today() + timedelta(days=3)).isoformat()

    def new_service(self):
        return BookingService(self.db, self.graph, CALENDARS, "offline-secret-" * 3, "9173")

    def stop_server(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def request(self, payload):
        conn = http.client.HTTPConnection(*self.server.server_address[:2], timeout=10)
        try:
            conn.request("POST", "/v1/bookings", json.dumps(payload),
                         {"Origin": ORIGIN, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def row(self, device, owner="甲同学", start="12:00", end="13:00", pin="0421"):
        return {"action": "create", "device": device, "day": self.day, "start": start,
                "end": end, "owner": owner, "phone": "18800000001", "location": "private room",
                "notes": "private test note", "pin": pin}

    def send(self, status, payload):
        actual, body = self.request(payload)
        self.assertEqual(status, actual, body)
        return body

    def calendar(self, device):
        body = self.send(200, {"action": "calendar", "device": device, "month": self.day[:7]})
        return body["devices"][device].get(self.day, [])

    def unlock(self, row, pin):
        return {k: row[k] for k in ("device", "day", "start", "end")} | {"action":"unlock", "pin":pin}

    def test_seven_calendars_route_independently_and_keep_private_fields(self):
        for device in DEVICES:
            with self.subTest(device=device):
                row = self.row(device, owner=device + "学生")
                self.send(201, row)
                slots = self.calendar(device)
                self.assertEqual(slots, [["12:00", "13:00", row["owner"]]])
                [event] = self.mailbox.events[CALENDARS[device]].values()
                self.assertIn(row["owner"], event["subject"])
                serialized = json.dumps(event, ensure_ascii=False)
                for key in ("phone", "location", "notes", "pin"):
                    self.assertNotIn(row[key], serialized)
        self.assertEqual(self.mailbox.post_count, 7)

    def test_racing_requests_owner_permissions_reschedule_and_cancel(self):
        device = "weak-field"
        a = self.row(device)
        b = self.row(device, owner="乙同学", start="12:30", end="13:30", pin="9656")
        barrier = threading.Barrier(2)

        def simultaneous(row):
            barrier.wait(timeout=5)
            return self.request(row)

        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results = list(pool.map(simultaneous, [a, b]))
        self.assertEqual(sorted(status for status, body in results), [201, 409], results)
        self.assertEqual(self.mailbox.post_count, 1)
        winner, loser = (a, b) if results[0][0] == 201 else (b, a)
        self.assertEqual(self.calendar(device), [[winner["start"], winner["end"], winner["owner"]]])
        self.send(403, self.unlock(winner, loser["pin"]))
        manager = self.send(200, self.unlock(winner, winner["pin"]))
        private = self.send(200, {"action":"read", **manager})
        self.assertEqual(private["phone"], winner["phone"])
        self.assertNotIn("pin", private)
        self.assertNotIn("verifier", private)
        other = self.send(201, self.row("sps", owner="丙同学", pin="9300"))
        self.send(403, {"action": "cancel", "id": other["id"], "revision": 1, "token": manager["token"]})
        changed = {**private, **manager, "action": "edit", "start": "14:00", "end": "15:00"}
        self.send(200, changed)
        self.assertEqual(self.calendar(device), [["14:00", "15:00", winner["owner"]]])
        self.send(409, changed)
        latest = self.send(200, {"action":"read", **manager})
        self.send(200, {"action":"cancel", **manager, "revision": latest["revision"]})
        self.assertEqual(self.calendar(device), [])
        self.assertEqual(self.mailbox.events[CALENDARS[device]], {})

    def test_outlook_busy_block_reserved_without_exposing_subject(self):
        device = "evico"
        self.mailbox.add_block(device, self.day)
        slots = self.calendar(device)
        self.assertEqual(len(slots), 1)
        self.assertEqual(slots[0][:2], ["14:00", "15:00"])
        self.assertNotIn("private meeting subject", json.dumps(slots))
        self.send(409, self.row(device, start="14:30", end="15:30"))
        self.send(201, self.row(device, start="15:00", end="16:00"))

    def test_ambiguous_write_recovers_after_service_restart(self):
        device = "nanomoke"
        self.mailbox.drop_next_post_response = True
        row = self.row(device)
        status, _ = self.request(row)
        self.assertGreaterEqual(status, 500)
        self.assertEqual(self.mailbox.post_count, 1)
        # Open a new service against the same on-disk ledger, as after a restart.
        self.new_service().reconcile()
        self.assertEqual(self.mailbox.post_count, 1)
        self.assertEqual(self.calendar(device), [["12:00", "13:00", row["owner"]]])
        manager = self.send(200, self.unlock(row, row["pin"]))
        private = self.send(200, {"action": "read", **manager})
        self.assertEqual(private["owner"], row["owner"])
        self.send(409, self.row(device, owner="第二位"))


if __name__ == "__main__":
    unittest.main()
