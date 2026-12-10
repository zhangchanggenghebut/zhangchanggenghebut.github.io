"""Translate an authorized, private SQLite backup of the frozen source for import."""

import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import sys

QUERY = """
  SELECT id, device, day, start, end, owner, phone, location, notes, revision, verifier
  FROM equipment_booking ORDER BY device, day, start, id
"""
CHALLENGE = b"HEBUT equipment booking cutover v1"


def main():
    if len(sys.argv) != 2 or sys.stdout.isatty():
        sys.exit("Provide a frozen SQLite backup and redirect stdout to a private pipe/file.")
    secret = os.environ.get("SOURCE_BOOKING_SECRET")
    if not secret:
        sys.exit("Inject the original signing key as SOURCE_BOOKING_SECRET.")
    uri = Path(sys.argv[1]).resolve(strict=True).as_uri() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as source:
        source.row_factory = sqlite3.Row
        source.execute("PRAGMA query_only=ON")
        source.execute("BEGIN")
        count = source.execute("SELECT COUNT(*) FROM equipment_booking").fetchone()[0]
        records = [dict(row) for row in source.execute(QUERY)]
    if count != len(records):
        sys.exit("The source count is inconsistent.")
    key_check = hmac.new(secret.encode("utf-8"), CHALLENGE, hashlib.sha256).hexdigest()
    json.dump(dict(version=1, count=count, keyCheck=key_check, records=records),
              sys.stdout, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, sqlite3.Error, UnicodeError):
        sys.exit("Private export failed. No source fields were logged.")
