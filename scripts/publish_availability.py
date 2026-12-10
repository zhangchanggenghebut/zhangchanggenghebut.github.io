"""Publish equipment, booked times and public booking names to the website."""

import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

DEVICES = ("weak-field", "sps", "evico", "rotating", "nanomoke", "vibrometer", "ppms")
SLOT_TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
MAX_RESPONSE = 4 * 1024 * 1024


class SnapshotError(Exception):
    """Safe to report without exposing data from the source."""


def month_offset(day, offset):
    year, month = divmod(day.year * 12 + day.month - 1 + offset, 12)
    return f"{year:04d}-{month + 1:02d}"


def clean_day(day, first, last):
    if not isinstance(day, str):
        raise SnapshotError("Invalid calendar date.")
    try:
        parsed = dt.date.fromisoformat(day)
    except ValueError:
        raise SnapshotError("Invalid calendar date.") from None
    if day != parsed.isoformat() or not first <= day[:7] <= last:
        raise SnapshotError("Date outside requested calendar coverage.")
    return day


def clean_slot(start, end, owner):
    if (not isinstance(start, str) or not SLOT_TIME.fullmatch(start)
            or not isinstance(end, str) or not (SLOT_TIME.fullmatch(end) or end == "24:00")
            or start >= end):
        raise SnapshotError("Invalid calendar time interval.")
    if not isinstance(owner, str) or len(owner) > 80:
        raise SnapshotError("Invalid public booking name.")
    name = " ".join(owner.split())
    # A contact accidentally entered in the name field must not enter Git history.
    if "@" in name or re.search(r"\d(?:[ ()+.\-]*\d){6}", name):
        name = "—"
    return [start, end, name]


def read_json(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise SnapshotError("A fixed HTTPS calendar source is required.")
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "equipment-calendar-publisher/1"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=15) as response:
                if response.status != 200 or response.headers.get_content_type() != "application/json":
                    raise SnapshotError("Unexpected calendar source response.")
                data = response.read(MAX_RESPONSE + 1)
            if len(data) > MAX_RESPONSE:
                raise SnapshotError("Calendar response too large.")
            return json.loads(data)
        except HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504):
                raise SnapshotError(f"Calendar source returned HTTP {error.code}.") from None
        except (URLError, TimeoutError, ConnectionError):
            pass
        except (ValueError, UnicodeError):
            raise SnapshotError("Calendar response is not valid JSON.") from None
        if attempt < 2:
            time.sleep(2 ** attempt)
    raise SnapshotError("Calendar source did not return a complete response after retries.")


def timestamp(value):
    if not isinstance(value, str):
        raise SnapshotError("Missing calendar timestamp.")
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise SnapshotError("Invalid calendar timestamp.") from None
    if parsed.tzinfo is None or parsed.utcoffset() != dt.timedelta(0):
        raise SnapshotError("A UTC timestamp is required.")
    return parsed


def clean_export(result, now):
    today = now.astimezone(ZoneInfo("Asia/Shanghai"))
    first, last = month_offset(today, -1), month_offset(today, 6)
    if (not isinstance(result, dict) or type(result.get("version")) is not int or result["version"] != 2
            or result.get("firstMonth") != first or result.get("lastMonth") != last
            or not isinstance(result.get("devices"), dict)
            or set(result["devices"]) != set(DEVICES)):
        raise SnapshotError("Calendar export does not cover every requested device and month.")
    devices = {}
    for device in DEVICES:
        days = result["devices"][device]
        if not isinstance(days, dict):
            raise SnapshotError("Invalid device calendar.")
        devices[device] = {}
        for day, slots in days.items():
            clean_day(day, first, last)
            if not isinstance(slots, list):
                raise SnapshotError("Invalid calendar intervals.")
            intervals = []
            for slot in slots:
                if not isinstance(slot, list) or len(slot) != 3:
                    raise SnapshotError("Invalid calendar interval.")
                intervals.append(clean_slot(*slot))
            if intervals:
                intervals.sort()
                if any(first[1] > second[0] for first, second in zip(intervals, intervals[1:])):
                    raise SnapshotError("Calendar contains overlapping time intervals.")
                devices[device][day] = intervals
    checked = timestamp(result.get("updatedAt"))
    age = now - checked
    if not -dt.timedelta(minutes=5) <= age <= dt.timedelta(hours=1):
        raise SnapshotError("Source timestamp is stale or in the future.")
    return {
        "version": 2,
        "firstMonth": first,
        "lastMonth": last,
        "updatedAt": checked.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "devices": devices,
    }


def needs_publication(path, snapshot):
    try:
        previous = json.loads(path.read_text(encoding="utf-8"))
        last_check = timestamp(previous["updatedAt"])
    except (FileNotFoundError, ValueError, KeyError, TypeError, SnapshotError):
        return True
    current = timestamp(snapshot["updatedAt"])
    if current < last_check:
        raise SnapshotError("Source timestamp predates the published snapshot.")
    return (any(previous.get(key) != snapshot[key]
                for key in ("version", "firstMonth", "lastMonth", "devices"))
            or current - last_check >= dt.timedelta(hours=6))


def save_snapshot(output, snapshot):
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=output.parent, encoding="utf-8", delete=False) as file:
        tmp = Path(file.name)
        try:
            json.dump(snapshot, file, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    try:
        tmp.chmod(0o644)
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export-url", required=True)
    parser.add_argument("--output", type=Path, default=Path("assets/data/equipment-occupancy.json"))
    args = parser.parse_args()
    result = read_json(args.export_url)
    snapshot = clean_export(result, dt.datetime.now(dt.timezone.utc))
    if needs_publication(args.output, snapshot):
        save_snapshot(args.output, snapshot)
        print("Checked all calendars. Snapshot written.")
    else:
        print("Checked all calendars. Published snapshot is current.")


if __name__ == "__main__":
    try:
        main()
    except SnapshotError as error:
        sys.exit(str(error))
