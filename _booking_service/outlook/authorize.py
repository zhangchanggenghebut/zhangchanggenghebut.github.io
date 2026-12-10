"""Microsoft Graph delegated credentials, maintained on the booking server (Linux)."""

import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

from devices import configured_devices


AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0/"
GRAPH = "https://graph.microsoft.com/v1.0/"
SCOPE = "https://graph.microsoft.com/Calendars.ReadWrite offline_access"
DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"


class AuthError(Exception):
    """Messages are safe to show to the administrator."""


class _NoRedirect(HTTPRedirectHandler):
    # urllib otherwise follows redirects, potentially forwarding authorization headers.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request(req):
    try:
        with build_opener(_NoRedirect).open(req, timeout=12) as response:
            return json.load(response)
    except HTTPError as exc:
        try:
            error = json.loads(exc.read(8192)).get("error")
        except (ValueError, AttributeError):
            error = None
        # Only return identifiers that our caller recognizes. Never print an upstream
        # description, body, URL query string, access token or refresh token.
        known = {"authorization_pending", "slow_down", "authorization_declined",
                 "access_denied", "expired_token", "invalid_grant", "invalid_client",
                 "invalid_scope", "bad_verification_code", "interaction_required"}
        if isinstance(error, str) and error in known:
            return {"error": error}
        raise AuthError(f"Microsoft returned HTTP {exc.code}.") from None
    except (OSError, URLError, ValueError):
        raise AuthError("Could not read the Microsoft response.") from None


def _oauth_request(endpoint, fields):
    return _request(Request(AUTHORITY + endpoint, data=urlencode(fields).encode("ascii"),
                            headers={"Accept": "application/json"}))


def _private_file(path, flags):
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        os.close(fd)
        raise AuthError("The token and lock files must be regular, owner-only files.")
    return fd


def _require_outside_repository(path):
    target = path.resolve()
    for ancestor in Path(__file__).resolve().parents:
        if ancestor.name == "_booking_service":
            root = ancestor.parent
        elif (ancestor / ".git").exists():
            root = ancestor
        else:
            continue
        if target == root or root in target.parents:
            raise AuthError("Keep token and calendar map files outside the website repository.")


class OutlookAuth:
    def __init__(self, client_id, cache_path):
        try:
            self.client_id = str(UUID(client_id))
        except (AttributeError, TypeError, ValueError):
            raise AuthError("Set OUTLOOK_CLIENT_ID to your public client application's ID.") from None
        self.cache = Path(cache_path)
        if not self.cache.is_absolute() or not self.cache.name:
            raise AuthError("OUTLOOK_TOKEN_CACHE needs an absolute private file path.")
        _require_outside_repository(self.cache)

    @classmethod
    def from_env(cls):
        return cls(os.environ.get("OUTLOOK_CLIENT_ID", ""), os.environ.get("OUTLOOK_TOKEN_CACHE", ""))

    @contextmanager
    def _locked(self):
        # Do not chmod another application's directory. Use a private subdirectory.
        parent = self.cache.parent
        parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise AuthError("Put the token cache in a private directory owned by the service account (0700).")
        with os.fdopen(_private_file(str(self.cache) + ".lock", os.O_RDWR | os.O_CREAT), "r+b") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def _read(self):
        try:
            with os.fdopen(_private_file(self.cache, os.O_RDONLY), "r") as src:
                value = json.load(src)
        except FileNotFoundError:
            raise AuthError("Run authorize.py login privately on the server first.") from None
        except (TypeError, ValueError):
            raise AuthError("Could not read the private token cache.") from None
        if not isinstance(value, dict) or value.get("client_id") != self.client_id:
            raise AuthError("The token cache does not match the configured application.")
        return value

    def _save(self, response, previous_refresh=None):
        if not isinstance(response, dict):
            raise AuthError("Invalid Microsoft token response.")
        if response.get("error") in ("invalid_grant", "interaction_required"):
            raise AuthError("Microsoft requires renewed consent. Run authorize.py login privately.")
        if response.get("error"):
            raise AuthError("Microsoft did not authorize this request.")
        access = response.get("access_token")
        refresh = response.get("refresh_token") or previous_refresh
        ttl = response.get("expires_in")
        if not (isinstance(access, str) and access and isinstance(refresh, str) and refresh
                and isinstance(ttl, int) and ttl > 0):
            raise AuthError("Microsoft did not return usable calendar credentials.")
        granted = response.get("scope")
        if isinstance(granted, str) and "calendars.readwrite" not in {
                item.lower().rsplit("/", 1)[-1] for item in granted.split()}:
            raise AuthError("Calendar read/write permission was not granted.")
        value = {"client_id": self.client_id, "access_token": access, "refresh_token": refresh,
                 "expires": int(time.time()) + ttl}
        fd, name = tempfile.mkstemp(dir=self.cache.parent, prefix=".oauth-")
        try:
            with os.fdopen(fd, "w") as out:
                json.dump(value, out)
                out.flush()
                os.fsync(out.fileno())
            os.replace(name, self.cache)
            directory = os.open(self.cache.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        finally:
            Path(name).unlink(missing_ok=True)
        return access

    def access_token(self):
        with self._locked():
            cached = self._read()
            if cached.get("expires", 0) > time.time() + 120 and cached.get("access_token"):
                return cached["access_token"]
            refresh = cached.get("refresh_token")
            if not isinstance(refresh, str) or not refresh:
                raise AuthError("Run authorize.py login privately to renew consent.")
            response = _oauth_request("token", {"client_id": self.client_id,
                                      "grant_type": "refresh_token", "refresh_token": refresh,
                                      "scope": SCOPE})
            return self._save(response, previous_refresh=refresh)

    def login(self):
        # The short user code is shown only on the owner's interactive terminal.
        # Do not run this flow in unattended jobs, log collectors or chat sessions.
        if not sys.stdin.isatty() or not sys.stderr.isatty():
            raise AuthError("Run login in the administrator's interactive terminal.")
        response = _oauth_request("devicecode", {"client_id": self.client_id, "scope": SCOPE})
        required = ("device_code", "user_code", "expires_in")
        if not isinstance(response, dict) or not all(response.get(k) for k in required):
            raise AuthError("Microsoft could not start device sign-in. Confirm public client flows are enabled.")
        code = response["user_code"]
        if not isinstance(code, str) or not code.isascii() or not code.replace("-", "").isalnum():
            raise AuthError("Microsoft returned an invalid user code.")
        print("On your own browser, open https://microsoft.com/devicelogin and enter", code,
              "\nSign in with the Outlook.com account that owns the configured equipment calendars."
              "\nMicrosoft grants calendar read/write permission for the account. The booking service"
              " will use only the seven IDs in its local calendar map.", file=sys.stderr)
        expires = time.monotonic() + int(response["expires_in"])
        interval = max(1, int(response.get("interval", 5)))
        while time.monotonic() + interval < expires:
            time.sleep(interval)
            result = _oauth_request("token", {"client_id": self.client_id, "grant_type": DEVICE_GRANT,
                                             "device_code": response["device_code"]})
            error = result.get("error")
            if error == "authorization_pending":
                continue
            if error == "slow_down":
                interval += 5
                continue
            with self._locked():
                self._save(result)
            return
        raise AuthError("Microsoft sign-in expired. Run login again when ready.")

    def calendars(self, *, equipment_only=False, owned_only=False):
        url = GRAPH + "me/calendars?$select=id,name,canEdit,isDefaultCalendar"
        signed_in_owner = None
        if owned_only:
            metadata = _request(Request(GRAPH + "me/calendar?$select=owner", headers={
                "Authorization": "Bearer " + self.access_token(), "Accept": "application/json"}))
            owner = metadata.get("owner") or {}
            if not isinstance(owner.get("address"), str) or not owner["address"].strip():
                raise AuthError("Could not verify the owner of the default Outlook calendar.")
            signed_in_owner = owner["address"].strip().casefold()
            url += ",owner"
        visited = set()
        while url:
            parsed = urlsplit(url)
            if (parsed.scheme != "https" or parsed.netloc != "graph.microsoft.com"
                    or not parsed.path.startswith("/v1.0/") or parsed.fragment or url in visited):
                raise AuthError("Microsoft returned an invalid calendar pagination link.")
            visited.add(url)
            page = _request(Request(url, headers={"Authorization": "Bearer " + self.access_token(),
                                                  "Accept": "application/json"}))
            if not isinstance(page, dict) or not isinstance(page.get("value"), list):
                raise AuthError("Microsoft returned an invalid calendar list.")
            for item in page["value"]:
                if equipment_only and item.get("isDefaultCalendar"):
                    continue
                if owned_only:
                    address = (item.get("owner") or {}).get("address")
                    if (item.get("isDefaultCalendar") is not False
                            or not isinstance(address, str) or address.strip().casefold() != signed_in_owner):
                        continue
                if item.get("canEdit") and isinstance(item.get("id"), str):
                    yield {"name": item.get("name"), "id": item["id"]}
            url = page.get("@odata.nextLink")


def _mapping_from_names(path, devices):
    def distinct_keys(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise AuthError("Duplicate equipment key in OUTLOOK_CALENDAR_NAMES.")
        return result
    try:
        names = json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=distinct_keys)
    except (OSError, ValueError, UnicodeError):
        raise AuthError("OUTLOOK_CALENDAR_NAMES must point to a readable JSON file.") from None
    if (not isinstance(names, dict) or set(names) != set(devices)
            or any(not isinstance(name, str) or not name.strip() for name in names.values())
            or len(set(names.values())) != len(devices)):
        raise AuthError("Provide one distinct calendar display name for each configured equipment ID.")
    return names


def make_mapping(auth, names_path, output_path):
    try:
        devices = configured_devices()
    except ValueError as error:
        raise AuthError(str(error)) from None
    names = _mapping_from_names(names_path, devices)
    output = Path(output_path)
    if not output.is_absolute() or not output.name:
        raise AuthError("OUTLOOK_CALENDAR_MAP must be an absolute path in a private directory.")
    _require_outside_repository(output)
    parent = output.parent
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = parent.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise AuthError("The calendar map directory must be owned by the service account with mode 0700.")
    if os.path.lexists(output):
        raise AuthError("OUTLOOK_CALENDAR_MAP already exists. Choose a new private path for a new mapping.")
    wanted = {name: set() for name in names.values()}
    for item in auth.calendars(equipment_only=True, owned_only=len(devices) == 1):
        if item["name"] in wanted:
            wanted[item["name"]].add(item["id"])
    mapping = {}
    for device in devices:
        matches = wanted[names[device]]
        if len(matches) != 1:
            raise AuthError(f"{device}: expected exactly one editable non-default Outlook calendar with this name.")
        mapping[device] = next(iter(matches))
    if len(set(mapping.values())) != len(devices):
        raise AuthError("Each equipment calendar must have its own Outlook ID.")
    # link(2) creates the destination without clobbering an existing map, even if
    # another administrator finishes the same setup concurrently.
    fd, temporary = tempfile.mkstemp(dir=parent, prefix=".calendar-map-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as target:
            json.dump(mapping, target, indent=2)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        try:
            os.link(temporary, output)
        except FileExistsError:
            raise AuthError("OUTLOOK_CALENDAR_MAP already exists. Choose a new private path.") from None
        directory = os.open(parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(temporary).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Authorize the booking backend with Microsoft.")
    parser.add_argument("command", choices=["login", "map", "calendars"])
    command = parser.parse_args().command
    try:
        auth = OutlookAuth.from_env()
        if command == "login":
            auth.login()
            print("Microsoft authorized the account. Run authorize.py map to match the configured equipment calendars.")
        elif command == "map":
            make_mapping(auth, os.environ.get("OUTLOOK_CALENDAR_NAMES", ""),
                         os.environ.get("OUTLOOK_CALENDAR_MAP", ""))
            print("Matched the configured equipment calendars and saved their IDs privately.")
        else:
            print(json.dumps(list(auth.calendars()), ensure_ascii=False, indent=2))
    except (AuthError, OSError) as exc:
        print(str(exc) if isinstance(exc, AuthError) else "Could not open the private credential files.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
