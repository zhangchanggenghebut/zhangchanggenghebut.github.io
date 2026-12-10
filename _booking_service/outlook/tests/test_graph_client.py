"""Graph protocol tests with empty, UTC and recurring-calendar sample responses."""

import io
import json
import sys
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from graph_client import GRAPH, MARKER, GraphClient, GraphError

BOOKING = "1828bdc1-785a-4cc5-a358-5ee1974ff705"
BASE = GRAPH + "/me/calendars/abc%2Bdef%2F%3D"
ROW = {
    "device": "weak-field", "day": "2026-12-15", "start": "12:00", "end": "13:00",
    "owner": "李老师", "phone": "18512345678", "notes": "sensitive notes", "pin": "0123",
}


def event(start, end, *, booking_id=None, owner=None, **fields):
    record = {"start": {"dateTime": start, "timeZone": "UTC"},
              "end": {"dateTime": end, "timeZone": "UTC"}, **fields}
    if booking_id:
        record["singleValueExtendedProperties"] = [{"id": MARKER, "value": booking_id + "|" + owner}]
    return record


def reply(body):
    return io.BytesIO(json.dumps(body).encode())


class GraphClientTests(unittest.TestCase):
    def setUp(self):
        self.graph = GraphClient(lambda: "test-grant", {"weak-field": "abc+def/="})
        self.open = Mock()
        self.graph._opener.open = self.open

    def test_calendarview_pages_times_privacy_and_recurring_items(self):
        current = event("2026-12-15T03:59:45.0000000", "2026-12-15T04:45:00.0000000",
                        booking_id=BOOKING, owner="李老师")
        overnight = event("2026-12-15T15:00:00", "2026-12-15T16:30:05",
                          subject="private subject", type="occurrence")
        free = event("2026-12-15T12:00:00Z", "2026-12-15T13:00:00Z", showAs="free")
        cancelled = dict(free, showAs="busy", isCancelled=True)
        cursor = BASE + "/calendarView?$skiptoken=next"
        self.open.side_effect = [reply({"value": [current, free], "@odata.nextLink": cursor}),
                                 reply({"value": [overnight, cancelled]})]
        rows = self.graph.availability("weak-field", "2026-12-15", "2026-12-16")
        self.assertEqual(rows, [
            {"day": "2026-12-15", "start": "11:59", "end": "12:45", "owner": "李老师", "booking_id": BOOKING},
            {"day": "2026-12-15", "start": "23:00", "end": "24:00", "owner": "—", "booking_id": None},
            {"day": "2026-12-16", "start": "00:00", "end": "00:31", "owner": "—", "booking_id": None},
        ])
        req = self.open.call_args_list[0].args[0]
        query = parse_qs(urlsplit(req.full_url).query)
        self.assertEqual(query["startDateTime"], ["2026-12-15T00:00:00+08:00"])
        self.assertEqual(query["endDateTime"], ["2026-12-17T00:00:00+08:00"])
        self.assertEqual(self.open.call_args_list[1].args[0].full_url, cursor)

    def test_bad_cursor_is_never_requested(self):
        self.open.return_value = reply({"value": [], "@odata.nextLink": "https://other.example/calendars"})
        with self.assertRaises(GraphError):
            self.graph.availability("weak-field", "2026-12-15", "2026-12-16")
        self.assertEqual(self.open.call_count, 1)

    def test_invalid_times_fail_closed(self):
        bad = event("2026-12-15T03:00:00", "2026-12-15T04:00:00")
        bad["start"]["timeZone"] = "unknown"
        self.open.return_value = reply({"value": [bad]})
        with self.assertRaises(GraphError):
            self.graph.availability("weak-field", "2026-12-15", "2026-12-16")

    def test_create_projects_only_public_booking_data(self):
        self.open.side_effect = [reply({"value": []}), reply({"id": "remote-id"})]
        self.assertEqual(self.graph.apply("create", BOOKING, ROW), "remote-id")
        lookup, create = [c.args[0] for c in self.open.call_args_list]
        self.assertIn("startswith", parse_qs(urlsplit(lookup.full_url).query)["$filter"][0])
        self.assertEqual(create.method, "POST")
        self.assertEqual(create.full_url, BASE + "/events")
        payload = json.loads(create.data)
        self.assertEqual(payload["transactionId"], BOOKING)
        self.assertEqual(payload["start"]["timeZone"], "China Standard Time")
        self.assertEqual(payload["singleValueExtendedProperties"][0]["value"], BOOKING + "|李老师")
        for key in ("phone", "notes", "pin"):
            self.assertNotIn(ROW[key], json.dumps(payload))

    def test_ambiguous_create_is_recovered_without_duplicate(self):
        self.open.side_effect = [reply({"value": []}), TimeoutError(),
                                 reply({"value": [{"id": "already-created"}]})]
        with self.assertRaises(GraphError) as error:
            self.graph.apply("create", BOOKING, ROW)
        self.assertTrue(error.exception.ambiguous)
        self.assertEqual(self.graph.apply("create", BOOKING, ROW), "already-created")
        self.assertEqual([c.args[0].method for c in self.open.call_args_list], ["GET", "POST", "GET"])

    def test_edit_keeps_id_cancel_is_idempotent(self):
        self.open.side_effect = [reply({"id": "id/1"}),
                                 HTTPError("https://graph.microsoft.com/", 404, "absent", {}, None)]
        self.assertEqual(self.graph.apply("edit", BOOKING, ROW, "id/1"), "id/1")
        self.assertIsNone(self.graph.apply("cancel", BOOKING, ROW, "id/1"))
        self.assertEqual([c.args[0].method for c in self.open.call_args_list], ["PATCH", "DELETE"])
        self.assertTrue(self.open.call_args.args[0].full_url.endswith("/events/id%2F1"))

    def test_corrupt_graph_response_never_confirms_creation(self):
        self.open.side_effect = [reply({"value": []}), reply({})]
        with self.assertRaises(GraphError) as error:
            self.graph.apply("create", BOOKING, ROW)
        self.assertTrue(error.exception.ambiguous)


if __name__ == "__main__":
    unittest.main()
