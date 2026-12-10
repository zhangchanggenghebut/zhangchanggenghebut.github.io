"""One-device staging remains explicit and confined to its configured Outlook calendar."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from authorize import AuthError, OutlookAuth, make_mapping
from booking import BookingService
from devices import DEVICE_IDS, configured_devices
from server import load_mapping


class PilotTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.names = self.root / "names.json"
        self.names.write_text(json.dumps({"weak-field": "Fixture Field Calendar"}))
        self.mapping = self.root / "mapping.json"
        self.pilot = patch.dict(os.environ, {"BOOKING_PILOT_DEVICE": "weak-field"})
        self.pilot.start()
        self.addCleanup(self.pilot.stop)

    def map_calendars(self, rows):
        auth = Mock(spec=OutlookAuth)
        auth.access_token.return_value = "fixture"
        auth.calendars = OutlookAuth.calendars.__get__(auth)
        with patch("authorize._request", side_effect=[{"owner": {"address": "owner@example.test"}},
                                                     {"value": rows}]):
            make_mapping(auth, self.names, self.mapping)

    def test_owned_pilot_and_public_allowlist(self):
        calendar = {"id": "correct", "name": "Fixture Field Calendar", "canEdit": True,
                    "isDefaultCalendar": False, "owner": {"address": "OWNER@example.test"}}
        other = dict(calendar, id="shared", owner={"address": "other@example.test"})
        self.map_calendars([other, dict(calendar, id="default", isDefaultCalendar=True),
                            dict(calendar, id="readonly", canEdit=False), calendar])
        mapping = load_mapping(self.mapping)
        self.assertEqual(mapping, {"weak-field": "correct"})
        graph = Mock()
        graph.availability.return_value = []
        service = BookingService(str(self.root / "pilot.sqlite"), graph, mapping, "test-secret-only", "7321")
        self.assertEqual(service.handle({"action": "calendar", "month": "2026-12", "device": "sps"}, "local")[0], 400)
        status, reply = service.handle({"action": "calendar", "month": "2026-12"}, "local")
        self.assertEqual(status, 200)
        self.assertEqual(set(reply["devices"]), {"weak-field"})
        graph.availability.assert_called_once_with("weak-field", "2026-12-01", "2026-12-31")

    def test_shared_or_ambiguous_match_is_rejected(self):
        row = {"id": "one", "name": "Fixture Field Calendar", "canEdit": True, "isDefaultCalendar": False,
               "owner": {"address": "owner@example.test"}}
        for rows in ([dict(row, owner={"address": "other@example.test"})], [row, dict(row, id="two")]):
            with self.assertRaises(AuthError):
                self.map_calendars(rows)
            self.assertFalse(self.mapping.exists())

    def test_partial_mixed_duplicate_unknown_and_production_configuration(self):
        self.mapping.write_text('{"weak-field":"a","weak-field":"b"}')
        with self.assertRaises(ValueError):
            load_mapping(self.mapping)
        self.mapping.write_text(json.dumps({k: k for k in DEVICE_IDS}))
        with self.assertRaises(ValueError):
            load_mapping(self.mapping)
        for invalid in ("", "imaginary-device"):
            with patch.dict(os.environ, {"BOOKING_PILOT_DEVICE": invalid}), self.assertRaises(ValueError):
                configured_devices()
        with patch.dict(os.environ):
            del os.environ["BOOKING_PILOT_DEVICE"]
            self.assertEqual(configured_devices(), DEVICE_IDS)
            self.assertEqual(len(load_mapping(self.mapping)), 7)
            self.mapping.write_text('{"weak-field":"a"}')
            with self.assertRaises(ValueError):
                load_mapping(self.mapping)
