import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from authorize import AuthError, OutlookAuth, make_mapping
from devices import DEVICE_IDS


class AuthorizeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name, "private", "token.json")
        self.auth = OutlookAuth("00000000-0000-0000-0000-000000000007", self.path)

    def put_cache(self, expires=1, refresh="old-refresh"):
        self.path.parent.mkdir(mode=0o700)
        self.path.write_text(json.dumps({"client_id": self.auth.client_id, "access_token": "old-access",
                             "refresh_token": refresh, "expires": expires}))
        self.path.chmod(0o600)

    def test_private_cache_rotates_refresh_once_across_concurrent_readers(self):
        self.put_cache()
        with patch("authorize._oauth_request", return_value={
                "access_token": "new-access", "refresh_token": "new-refresh", "expires_in": 3600,
                "scope": "Calendars.ReadWrite"}) as remote:
            results = []
            def reader():
                results.append(self.auth.access_token())
            threads = [threading.Thread(target=reader) for _ in range(6)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        self.assertEqual(results, ["new-access"] * 6)
        self.assertEqual(remote.call_count, 1)
        self.assertEqual(remote.call_args.args[1]["refresh_token"], "old-refresh")
        self.assertEqual(json.loads(self.path.read_text())["refresh_token"], "new-refresh")
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)

    def test_no_refresh_returned_preserves_current_refresh(self):
        self.put_cache()
        with patch("authorize._oauth_request", return_value={"access_token": "new-access", "expires_in": 3600}):
            self.assertEqual(self.auth.access_token(), "new-access")
        self.assertEqual(json.loads(self.path.read_text())["refresh_token"], "old-refresh")

    def test_reauthorization_error_keeps_cache_without_disclosing_details(self):
        self.put_cache()
        before = self.path.read_bytes()
        with patch("authorize._oauth_request", return_value={
                "error": "invalid_grant", "error_description": "secret-detail"}):
            with self.assertRaisesRegex(AuthError, "renewed consent") as raised:
                self.auth.access_token()
        self.assertNotIn("secret-detail", str(raised.exception))
        self.assertEqual(self.path.read_bytes(), before)

    def test_cache_directory_permissions_and_symlinks(self):
        self.put_cache(time.time() + 1000)
        self.path.parent.chmod(0o755)
        with self.assertRaises(AuthError):
            self.auth.access_token()
        self.path.parent.chmod(0o700)
        self.path.chmod(0o640)
        with self.assertRaises(AuthError):
            self.auth.access_token()
        target = self.path.parent / "other"
        self.path.rename(target)
        self.path.symlink_to(target)
        with self.assertRaises(OSError):
            self.auth.access_token()

    def test_device_poll_then_refreshable_cache_with_no_token_output(self):
        user_code = "DEMO-123"
        replies = [{"device_code": "private-device-code", "user_code": user_code, "expires_in": 900,
                    "interval": 2}, {"error": "authorization_pending"}, {"error": "slow_down"},
                   {"access_token": "hidden-access", "refresh_token": "hidden-refresh", "expires_in": 3600}]
        terminal = io.StringIO()
        with (contextlib.redirect_stderr(terminal), patch.object(terminal, "isatty", return_value=True),
              patch("authorize.sys.stdin.isatty", return_value=True),
              patch("authorize.time.sleep") as sleep, patch("authorize._oauth_request", side_effect=replies)):
            self.auth.login()
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [2, 2, 7])
        self.assertIn(user_code, terminal.getvalue())
        for secret in ("private-device-code", "hidden-access", "hidden-refresh"):
            self.assertNotIn(secret, terminal.getvalue())
        self.assertEqual(self.auth.access_token(), "hidden-access")

    def test_login_requires_owner_terminal(self):
        with patch("authorize.sys.stdin.isatty", return_value=False), patch("authorize._oauth_request") as remote:
            with self.assertRaisesRegex(AuthError, "interactive"):
                self.auth.login()
            remote.assert_not_called()

    def test_list_private_calendar_ids_and_reject_untrusted_pagination(self):
        self.put_cache(time.time() + 1000)
        page = {"value": [{"name": "SPS", "id": "fixture-a", "canEdit": True},
                          {"name": "Read-only", "id": "b", "canEdit": False}],
                "@odata.nextLink": "https://graph.microsoft.com.invalid/?page=2"}
        with patch("authorize._request", return_value=page) as remote:
            calendars = self.auth.calendars()
            self.assertEqual(next(calendars), {"name": "SPS", "id": "fixture-a"})
            with self.assertRaisesRegex(AuthError, "pagination"):
                next(calendars)
            self.assertEqual(remote.call_count, 1)

    def test_missing_permission_preserves_token(self):
        self.put_cache()
        with patch("authorize._oauth_request", return_value={
                "scope": "User.Read", "access_token": "wrong-scope", "expires_in": 3600}):
            with self.assertRaisesRegex(AuthError, "permission"):
                self.auth.access_token()
        self.assertEqual(json.loads(self.path.read_text())["access_token"], "old-access")

    def map_fixture(self):
        names = {device: "MAGS " + device for device in DEVICE_IDS}
        src = self.path.parent.parent / "names.json"
        src.write_text(json.dumps(names))
        rows = [{"name": name, "id": "calendar-" + device, "canEdit": True, "isDefaultCalendar": False}
                for device, name in names.items()]
        self.put_cache(time.time() + 1000)
        return src, self.path.parent / "map.json", rows

    def test_match_seven_only_skips_unrelated_and_read_only(self):
        src, target, rows = self.map_fixture()
        rows += [{"name": "My private diary", "id": "do-not-share", "canEdit": True},
                 {"name": rows[0]["name"], "id": "read-only-copy", "canEdit": False}]
        with patch("authorize._request", return_value={"value": rows}), contextlib.redirect_stdout(io.StringIO()) as out:
            make_mapping(self.auth, src, target)
            self.assertEqual(out.getvalue(), "")
        self.assertEqual(json.loads(target.read_text()), {key: "calendar-" + key for key in DEVICE_IDS})
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
        with self.assertRaisesRegex(AuthError, "already exists"), patch("authorize._request") as remote:
            make_mapping(self.auth, src, target)
        remote.assert_not_called()

    def test_ambiguous_or_missing_matches_cannot_create_partial_map(self):
        src, target, rows = self.map_fixture()
        other = {"name": rows[0]["name"], "id": "other", "canEdit": True}
        for page in (rows + [other], rows[1:], [dict(rows[0], isDefaultCalendar=True), *rows[1:]]):
            with patch("authorize._request", return_value={"value": page}):
                with self.assertRaisesRegex(AuthError, "weak-field"):
                    make_mapping(self.auth, src, target)
            self.assertFalse(target.exists())

    def test_reject_partial_and_duplicate_name_definitions_before_graph(self):
        src, target, rows = self.map_fixture()
        names = {device: row["name"] for device, row in zip(DEVICE_IDS, rows)}
        for invalid in ({"weak-field": "X"}, dict(names, sps=names["weak-field"])):
            src.write_text(json.dumps(invalid))
            with self.assertRaisesRegex(AuthError, "distinct"), patch("authorize._request") as remote:
                make_mapping(self.auth, src, target)
            remote.assert_not_called()
        self.assertFalse(target.exists())
