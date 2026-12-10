"""Booking-calendar access through the delegated Microsoft Graph v1.0 API."""

import json
import re
from datetime import date, datetime, time, timedelta, timezone
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

GRAPH = "https://graph.microsoft.com/v1.0"
SHANGHAI = timezone(timedelta(hours=8))
# A private, application-namespaced Outlook named property, independent of the event title.
MARKER = "String {97e477e8-8c95-4ba1-9b3d-bb76d052640a} Name MagsBooking"
EXPAND_MARKER = f"singleValueExtendedProperties($filter=id eq '{MARKER}')"


class GraphError(Exception):
    """No credential or event data is included in the public error message."""

    def __init__(self, status, *, retryable=False, ambiguous=False):
        self.status = status
        self.retryable = retryable
        self.ambiguous = ambiguous
        super().__init__(f"Outlook calendar request failed ({status})")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _uuid(value):
    try:
        return isinstance(value, str) and str(UUID(value)) == value
    except ValueError:
        return False


def _public_name(name):
    if not isinstance(name, str):
        return "—"
    name = " ".join(name.split())[:80]
    return "—" if not name or re.search(r"@|\d(?:[ ()+.\-]*\d){6}", name) else name


def _booking_marker(event):
    for prop in event.get("singleValueExtendedProperties", []):
        if prop.get("id") == MARKER and isinstance(prop.get("value"), str):
            booking_id, separator, owner = prop["value"].partition("|")
            if separator and _uuid(booking_id):
                return booking_id, _public_name(owner)
    return None, "—"


def _time_in_shanghai(field):
    # Request UTC from Graph. Reject an unexpected naive zone instead of shifting or
    # silently dropping a busy interval. Explicit ISO offsets are independently usable.
    dt = datetime.fromisoformat(field["dateTime"].replace("Z", "+00:00"))
    if dt.tzinfo is None:
        tz = field["timeZone"]
        if tz in ("UTC", "Etc/UTC"):
            dt = dt.replace(tzinfo=timezone.utc)
        elif tz in ("China Standard Time", "Asia/Shanghai"):
            dt = dt.replace(tzinfo=SHANGHAI)
        else:
            raise ValueError("Unrecognized calendar time zone")
    return dt.astimezone(SHANGHAI)


def _segment_event(event, lower, upper):
    if event.get("isCancelled") or event.get("showAs") == "free":
        return []
    start = max(lower, _time_in_shanghai(event["start"]))
    end = min(upper, _time_in_shanghai(event["end"]))
    if end <= start:
        return []
    # The UI books whole minutes. Any positive overlap occupies that minute.
    start = start.replace(second=0, microsecond=0)
    if end.second or end.microsecond:
        end = end.replace(second=0, microsecond=0) + timedelta(minutes=1)
    booking_id, owner = _booking_marker(event)
    rows = []
    while start < end:
        midnight = datetime.combine(start.date() + timedelta(days=1), time.min, SHANGHAI)
        rows.append({
            "day": start.date().isoformat(), "start": start.strftime("%H:%M"),
            "end": "24:00" if end >= midnight else end.strftime("%H:%M"),
            "owner": owner, "booking_id": booking_id,
        })
        start = midnight
    return rows


class GraphClient:
    def __init__(self, access_token_callable, mapping):
        self._get_token = access_token_callable
        self._calendars = dict(mapping)
        self._opener = build_opener(NoRedirect())

    def _calendar_url(self, device):
        return GRAPH + "/me/calendars/" + quote(self._calendars[device], safe="")

    def _request(self, method, url, payload=None):
        target = urlsplit(url)
        if (target.scheme != "https" or target.netloc != "graph.microsoft.com"
                or not target.path.startswith("/v1.0/") or target.fragment):
            raise GraphError(502)
        # Refresh failures occur before transmitting the calendar request.
        token = self._get_token()
        request = Request(url, method=method, headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/json",
            "Prefer": 'outlook.timezone="UTC", IdType="ImmutableId"',
        })
        if payload is not None:
            request.add_header("Content-Type", "application/json")
            request.data = json.dumps(payload).encode()
        writing = method != "GET"
        try:
            with self._opener.open(request, timeout=8) as response:
                body = response.read()
                if method == "DELETE" and not body:
                    return {}
                data = json.loads(body)
                if not isinstance(data, dict):
                    raise ValueError("Invalid Graph response")
                return data
        except HTTPError as error:
            transient = error.code in (408, 429) or 500 <= error.code < 600
            raise GraphError(error.code, retryable=transient,
                             ambiguous=writing and transient) from None
        except (URLError, OSError, HTTPException, ValueError):
            raise GraphError(503, retryable=True, ambiguous=writing) from None

    def _items(self, endpoint, params):
        url = endpoint + "?" + urlencode(params)
        visited = set()
        while url:
            # Follow only the original Graph collection, including its encoded cursor.
            if (not isinstance(url, str) or url in visited
                    or url.partition("?")[0] != endpoint or "#" in url):
                raise GraphError(502)
            visited.add(url)
            page = self._request("GET", url)
            if not isinstance(page.get("value"), list):
                raise GraphError(502)
            for item in page["value"]:
                if not isinstance(item, dict):
                    raise GraphError(502)
                yield item
            url = page.get("@odata.nextLink")

    def availability(self, device, day1, day2):
        """Return occupied Shanghai intervals for two inclusive ISO dates."""
        lower = datetime.combine(date.fromisoformat(day1), time.min, SHANGHAI)
        upper = datetime.combine(date.fromisoformat(day2) + timedelta(days=1), time.min, SHANGHAI)
        rows = []
        events = self._items(self._calendar_url(device) + "/calendarView", {
            "startDateTime": lower.isoformat(), "endDateTime": upper.isoformat(),
            "$select": "id,start,end,isCancelled,showAs",
            "$expand": EXPAND_MARKER, "$top": 200,
        })
        for event in events:
            try:
                rows.extend(_segment_event(event, lower, upper))
            except (KeyError, AttributeError, ValueError, TypeError, OverflowError):
                raise GraphError(502) from None
        return sorted(rows, key=lambda row: (row["day"], row["start"], row["end"]))

    def lookup(self, device, booking_id):
        """Recover the immutable event ID after a response was lost."""
        if not _uuid(booking_id):
            raise ValueError("Invalid booking ID")
        prop = f"ep/id eq '{MARKER}' and startswith(ep/value,'{booking_id}|')"
        items = list(self._items(self._calendar_url(device) + "/events", {
            "$filter": f"singleValueExtendedProperties/any(ep: {prop})",
            "$select": "id", "$top": 2,
        }))
        if not items:
            return None
        if len(items) != 1 or not isinstance(items[0].get("id"), str) or not items[0]["id"]:
            raise GraphError(502)
        return items[0]["id"]

    def apply(self, action, booking_id, row, event_id=None):
        """Create, update or remove a booking; repeating a pending operation is safe."""
        if not _uuid(booking_id) or action not in ("create", "edit", "cancel"):
            raise ValueError("Invalid booking operation")
        device = row["device"]
        events_url = self._calendar_url(device) + "/events"
        if event_id is None:
            event_id = self.lookup(device, booking_id)
        if action == "create" and event_id:
            return event_id
        if action == "cancel":
            if event_id:
                try:
                    self._request("DELETE", events_url + "/" + quote(event_id, safe=""))
                except GraphError as error:
                    if error.status != 404:
                        raise
            return None
        if action == "edit" and not event_id:
            raise GraphError(404)
        owner = _public_name(row["owner"])
        payload = {
            "subject": "设备预约 · " + owner,
            "start": {"dateTime": row["day"] + "T" + row["start"] + ":00", "timeZone": "China Standard Time"},
            "end": {"dateTime": row["day"] + "T" + row["end"] + ":00", "timeZone": "China Standard Time"},
            "showAs": "busy", "isReminderOn": False,
            "singleValueExtendedProperties": [{"id": MARKER, "value": booking_id + "|" + owner}],
        }
        if action == "edit":
            self._request("PATCH", events_url + "/" + quote(event_id, safe=""), payload)
            return event_id
        payload["transactionId"] = booking_id
        result = self._request("POST", events_url, payload)
        if not isinstance(result.get("id"), str) or not result["id"]:
            raise GraphError(502, retryable=True, ambiguous=True)
        return result["id"]
