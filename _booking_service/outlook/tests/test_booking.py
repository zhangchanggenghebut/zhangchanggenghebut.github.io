"""Regression coverage for cross-service reservation ownership, concurrency and recovery."""

import concurrent.futures
import hashlib
import hmac
import tempfile
import unittest
import uuid
from pathlib import Path

from booking import BookingService, validate_import_records


class FakeGraph:
    def __init__(self):
        self.events = {}
        self.external = []
        self.lose_response = False
        self.offline = False
        self.before_write_error = None

    def availability(self, device, first, last):
        if self.offline:
            raise TimeoutError()
        events = list(self.events.values()) + self.external
        return [row for row in events if row["device"] == device and first <= row["day"] <= last]

    def apply(self, action, booking_id, row, event_id):
        if self.before_write_error is not None:
            error, self.before_write_error = self.before_write_error, None
            raise error
        if action == "cancel":
            self.events.pop(booking_id, None)
        else:
            self.events[booking_id] = {**row, "booking_id": booking_id}
        if self.lose_response:
            self.lose_response = False
            raise TimeoutError()
        return None if action == "cancel" else "graph-" + booking_id


class BookingCases(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "bookings.db"
        self.graph = FakeGraph()
        self.secret = "a-strong-private-test-secret"
        self.mapping = {"weak-field": "ABC", "sps": "DEF"}
        self.service = self.new_service()
        self.row = {"device": "weak-field", "day": "2026-12-23", "start": "09:00", "end": "10:00",
                    "owner": "Test student", "notes": "private note", "location": "", "phone": "1234567"}

    def new_service(self, readonly=False):
        return BookingService(self.path, self.graph, self.mapping, self.secret, "0009", readonly)

    def call(self, action, **kwargs):
        return self.service.handle({**kwargs, "action": action}, "client")

    def create(self, **changes):
        return self.call("create", **{**self.row, "pin": "0013", **changes})

    def test_racing_instances_and_adjacent_times(self):
        other = self.new_service()
        payload = {**self.row, "action": "create", "pin": "0044"}
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            work = [pool.submit(service.handle, payload, "browser") for service in (other, self.service)]
            self.assertEqual(sorted(f.result()[0] for f in work), [201, 409])
        self.assertEqual(self.create(start="10:00", end="10:01")[0], 201)
        self.assertEqual(self.create(device="sps")[0], 201)
        self.assertEqual(len(self.graph.events), 3)

    def test_private_fields_and_booking_scoped_token(self):
        _, first = self.create()
        _, second = self.create(start="12:00", end="14:00", owner="other@example.com")
        self.assertEqual(self.call("unlock", **self.row, pin="0011")[0], 403)
        _, proof = self.call("unlock", **self.row, pin="0013")
        self.assertEqual(self.call("read", id=first["id"], token=proof["token"])[1]["notes"], self.row["notes"])
        self.assertEqual(self.call("cancel", id=second["id"], revision=1, token=proof["token"])[0], 403)
        self.assertEqual(self.call("list", month="2026-12", token=proof["token"])[0], 403)
        _, snapshot = self.call("calendar", month="2026-12", device="weak-field")
        self.assertEqual(snapshot["devices"]["weak-field"][self.row["day"]], [
            ["09:00", "10:00", "Test student"], ["12:00", "14:00", "—"]])
        self.assertNotIn("private note", str(snapshot))
        self.assertNotIn("1234567", str(snapshot))
        self.assertNotIn(first["id"], str(snapshot))

    def test_ambiguous_create_move_and_cancel_replay(self):
        self.graph.lose_response = True
        self.assertEqual(self.create()[0], 503)
        restarted = self.new_service()
        self.assertEqual(restarted.reconcile(), 0)
        self.assertEqual(len(self.graph.events), 1)
        _, proof = self.call("unlock", **self.row, pin="0013")
        move = {**self.row, **proof, "day": "2026-12-24", "revision": 1}
        self.graph.lose_response = True
        self.assertEqual(self.call("edit", **move)[0], 503)
        self.assertEqual(self.create()[0], 409)
        self.assertEqual(self.create(day=move["day"])[0], 409)
        self.assertEqual(restarted.reconcile(), 0)
        self.assertEqual(self.call("read", **proof)[1]["revision"], 2)
        self.assertEqual(self.call("edit", **move)[0], 409)
        self.assertEqual(self.create()[0], 201)
        self.graph.lose_response = True
        self.assertEqual(self.call("cancel", **proof, revision=2)[0], 503)
        self.assertEqual(self.create(day=move["day"])[0], 409)
        self.assertEqual(restarted.reconcile(), 0)
        self.assertEqual(self.call("read", **proof)[0], 404)
        self.assertEqual(self.create(day=move["day"])[0], 201)

    def test_manual_busy_blocks_changes_before_dispatch(self):
        external = {**self.row, "booking_id": None, "owner": "private external title"}
        self.graph.external.append(external)
        self.assertEqual(self.create()[0], 409)
        _, snapshot = self.call("calendar", device="weak-field", month="2026-12")
        self.assertEqual(snapshot["devices"]["weak-field"][self.row["day"]], [["09:00", "10:00", ""]])
        self.graph.external.clear()
        self.assertEqual(self.create()[0], 201)
        _, proof = self.call("unlock", **self.row, pin="0013")
        self.graph.external.append({**external, "day": "2026-12-25"})
        self.assertEqual(self.call("edit", **{**self.row, **proof, "day": "2026-12-25", "revision": 1})[0], 409)
        self.assertEqual(self.call("read", **proof)[1]["day"], self.row["day"])

    def test_read_outage_does_not_report_empty(self):
        self.graph.offline = True
        self.assertEqual(self.call("calendar", month="2026-12")[0], 503)
        self.assertEqual(self.create()[0], 503)
        self.graph.offline = False
        self.assertEqual(self.service.reconcile(), 0)
        self.assertEqual(len(self.graph.events), 1)

    def test_definitive_rejection_releases_proposed_interval(self):
        class Rejected(Exception):
            status = 403
            ambiguous = False
            retryable = False

        self.graph.before_write_error = Rejected()
        self.assertEqual(self.create()[0], 503)
        self.assertEqual(self.service.reconcile(), 0)
        self.assertEqual(self.create()[0], 201)

    def test_late_external_event_blocks_replay_without_duplicate(self):
        self.graph.before_write_error = TimeoutError()
        self.assertEqual(self.create()[0], 503)
        self.graph.external = [{**self.row, "booking_id": None}]
        self.assertEqual(self.service.reconcile(), 1)
        self.assertFalse(self.graph.events)
        self.graph.external.clear()
        self.assertEqual(self.service.reconcile(), 0)
        self.assertEqual(len(self.graph.events), 1)

    def test_source_snapshot_retry_and_recovery(self):
        migrator = self.new_service(readonly=True)
        key = str(uuid.uuid4())
        verifier = hmac.digest(self.secret.encode(), ("pin:" + key + ":0012").encode(), hashlib.sha256).hex()
        row = {**self.row, "phone": None, "id": key, "revision": 8, "verifier": verifier}
        self.assertEqual(validate_import_records([row], self.mapping), 1)
        self.assertEqual(migrator.import_records([row]), 1)
        self.assertEqual(migrator.import_records([row]), 1)
        with self.assertRaises(ValueError):
            migrator.verify_imported([row])
        self.assertEqual(migrator.reconcile(), 0)
        self.assertEqual(migrator.verify_imported([row]), 1)
        with self.assertRaises(ValueError):
            migrator.import_records([{**row, "revision": 9}])
        with self.assertRaises(ValueError):
            migrator.verify_imported([])
        with self.assertRaises(ValueError):
            validate_import_records([row, {**row, "id": str(uuid.uuid4())}], self.mapping)
        with self.assertRaises(ValueError):
            validate_import_records([{**row, "owner": " trailing "}], self.mapping)
        _, proof = self.call("unlock", **self.row, pin="0012")
        self.assertEqual(self.call("read", **proof)[1]["revision"], 8)

    def test_admin_pin_budget_is_persistent(self):
        for _ in range(12):
            self.assertEqual(self.call("admin-login", pin="0001")[0], 403)
        self.assertEqual(self.new_service().handle({"action": "admin-login", "pin": "0009"}, "client")[0], 429)
        code, admin = self.service.handle({"action": "admin-login", "pin": "0009"}, "other")
        self.assertEqual(code, 200)
        self.assertEqual(self.call("list", **admin, month="2026-12"), (200, {"items": []}))


if __name__ == "__main__":
    unittest.main()
