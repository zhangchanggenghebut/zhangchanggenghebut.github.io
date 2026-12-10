"""Check a private frozen source manifest or queue its bookings for Outlook."""

import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import sys


class ImportErrorMessage(Exception):
    """Messages safe to print without exposing a reservation or credential."""


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ImportErrorMessage("The frozen snapshot contains duplicate JSON keys.")
        result[key] = value
    return result


def load_snapshot(source, secret):
    if not secret:
        raise ImportErrorMessage("Set BOOKING_SECRET to the original private signing key.")
    try:
        snapshot = json.load(source, object_pairs_hook=unique_keys)
    except (ValueError, UnicodeError, RecursionError):
        raise ImportErrorMessage("The frozen snapshot is not valid JSON.") from None
    if not isinstance(snapshot, dict) or type(snapshot.get("version")) is not int or snapshot["version"] != 1:
        raise ImportErrorMessage("Unsupported snapshot format.")
    rows = snapshot.get("records")
    count = snapshot.get("count")
    if not isinstance(rows, list) or type(count) is not int or count != len(rows):
        raise ImportErrorMessage("The independent source count is missing or inconsistent.")
    expected = hmac.new(secret.encode(), b"HEBUT equipment booking cutover v1", hashlib.sha256).hexdigest()
    proof = snapshot.get("keyCheck")
    if not isinstance(proof, str) or not re.fullmatch(r"[0-9a-f]{64}", proof) or not hmac.compare_digest(proof, expected):
        raise ImportErrorMessage("The configured signing key does not match the frozen source.")
    return rows


def main(argv=None, source=None, environment=None):
    args = argparse.ArgumentParser(description=__doc__)
    mode = args.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", dest="mode", action="store_const", const="check",
                      help="validate the source without opening the target database")
    mode.add_argument("--apply", dest="mode", action="store_const", const="apply",
                      help="queue the verified source on an isolated target without contacting Microsoft")
    mode.add_argument("--verify", dest="mode", action="store_const", const="verify",
                      help="compare the entire source with the published records saved in the local database")
    args.add_argument("--database", help="absolute path to the private SQLite database (or BOOKING_DB)")
    options = args.parse_args(argv)
    source = sys.stdin if source is None else source
    environment = os.environ if environment is None else environment
    if source.isatty():
        raise ImportErrorMessage("Pipe the private snapshot through standard input.")
    secret = environment.get("BOOKING_SECRET", "")
    records = load_snapshot(source, secret)

    from booking import BookingService, validate_import_records
    from server import DEVICE_IDS
    validate_import_records(records, DEVICE_IDS)
    if options.mode == "check":
        print(f"Validated frozen bookings: {len(records)}.")
        return

    path = Path(options.database or environment.get("BOOKING_DB") or "")
    if not path.is_absolute():
        raise ImportErrorMessage("Specify an absolute path to the target database.")
    if options.mode == "verify" and not path.is_file():
        raise ImportErrorMessage("The destination database does not exist.")

    # The offline CLI never serves requests or constructs an OAuth client.
    # IDs and authorization are resolved by the service when it publishes the queue.
    service = BookingService(str(path), None, {device: device for device in DEVICE_IDS}, secret, "0000", readonly=True)
    if options.mode == "apply":
        service.import_records(records)
        print(f"Local bookings checked or queued: {len(records)}. Reconcile before verification.")
    else:
        service.verify_imported(records)
        print(f"Local bookings matched with completed Outlook writes: {len(records)}.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except ImportErrorMessage as error:
        sys.exit(str(error))
    except Exception:
        # Validation/driver errors can contain full private fields or paths.
        sys.exit("Migration did not complete. Check source fields and target state in the private administrator environment.")
