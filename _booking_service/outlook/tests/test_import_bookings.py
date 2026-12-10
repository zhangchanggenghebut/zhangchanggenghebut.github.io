import contextlib
import hashlib
import hmac
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import import_bookings


SECRET = "signing-key-only-for-this-test"
BOOKING_ID = "689f2ea4-e54a-4d11-8536-320d6582626a"


def proof(message):
    return hmac.new(SECRET.encode(), message.encode(), hashlib.sha256).hexdigest()


def manifest():
    return {
        "version": 1,
        "count": 1,
        "keyCheck": proof("HEBUT equipment booking cutover v1"),
        "records": [{
            "id": BOOKING_ID, "device": "weak-field", "day": "2026-12-16",
            "start": "12:00", "end": "13:00", "owner": "Test student", "phone": None,
            "location": "", "notes": "", "revision": 3, "verifier": proof(f"pin:{BOOKING_ID}:0123"),
        }],
    }


class TestFrozenMigration(unittest.TestCase):
    def invoke(self, operation, source, target):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            import_bookings.main([operation], io.StringIO(json.dumps(source)),
                                 {"BOOKING_DB": str(target), "BOOKING_SECRET": SECRET})
        return output.getvalue()

    def test_count_and_proof_must_match(self):
        for key, invalid in [("count", False), ("count", None), ("count", 2),
                             ("keyCheck", "Z" * 64), ("keyCheck", "0" * 64),
                             ("keyCheck", 123), ("version", True)]:
            with self.subTest(key=key, value=invalid):
                data = manifest()
                data[key] = invalid
                with self.assertRaises(import_bookings.ImportErrorMessage):
                    import_bookings.load_snapshot(io.StringIO(json.dumps(data)), SECRET)

    def test_duplicate_json_keys_rejected_without_echoing_content(self):
        source = '{"private name": 1, "private name": 2}'
        with self.assertRaises(import_bookings.ImportErrorMessage) as error:
            import_bookings.load_snapshot(io.StringIO(source), SECRET)
        self.assertNotIn("private name", str(error.exception))

    def test_check_never_opens_database_and_recognizes_empty_source(self):
        data = manifest()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp, "never-created.db")
            self.assertIn("bookings: 1", self.invoke("--check", data, target))
            data.update(count=0, records=[])
            self.assertIn("bookings: 0", self.invoke("--check", data, target))
            self.assertFalse(target.exists())

    def test_apply_then_retry_and_verify_require_publication(self):
        data = manifest()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp, "cutover.sqlite")
            first = self.invoke("--apply", data, target)
            self.assertEqual(first, self.invoke("--apply", data, target))
            self.assertNotIn(data["records"][0]["owner"], first)
            with self.assertRaises(ValueError):
                self.invoke("--verify", data, target)
            altered = manifest()
            altered["records"][0]["owner"] = "A different student"
            with self.assertRaises(ValueError):
                self.invoke("--apply", altered, target)
            with self.assertRaises(ValueError):
                self.invoke("--apply", dict(data, count=0, records=[]), target)

    def test_completed_import_preserves_original_pin_and_revision(self):
        from booking import BookingService
        from server import DEVICE_IDS

        class RecordingCalendar:
            def __init__(self):
                self.calls = []

            def availability(self, device, day1, day2):
                return []

            def apply(self, action, booking_id, row, event_id=None):
                self.calls.append((action, booking_id))
                return "event-" + booking_id

        data = manifest()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp, "cutover.sqlite")
            self.invoke("--apply", data, target)
            remote = RecordingCalendar()
            api = BookingService(str(target), remote, {key: key for key in DEVICE_IDS}, SECRET, "1234")
            api.reconcile()
            self.assertEqual(remote.calls, [("create", BOOKING_ID)])
            self.assertIn("writes: 1", self.invoke("--verify", data, target))
            self.invoke("--apply", data, target)
            api.reconcile()
            self.assertEqual(len(remote.calls), 1)
            status, session = api.handle({"action": "unlock", "id": BOOKING_ID, "pin": "0123"}, "test-client")
            self.assertEqual(status, 200, session)
            status, row = api.handle({"action": "read", "id": BOOKING_ID, "token": session["token"]}, "test-client")
            self.assertEqual(status, 200)
            self.assertEqual(row["revision"], 3)
            self.assertEqual(row["owner"], "Test student")


if __name__ == "__main__":
    unittest.main()
