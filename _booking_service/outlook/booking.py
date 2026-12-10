"""Reservation rules and durable Microsoft Graph write coordination."""

import calendar
import contextlib
import datetime as dt
import fcntl
import hashlib
import hmac
import json
import logging
import os
import re
import sqlite3
import time
import uuid

LOG = logging.getLogger(__name__)
DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
MONTH = re.compile(r"[0-9]{4}-(?:0[1-9]|1[0-2])")
TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
PIN = re.compile(r"[0-9]{4}")
IDENTIFIER = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
BEIJING = dt.timezone(dt.timedelta(hours=8))
BUSY = "时段已被占用，请换一个时段。"
UNAVAILABLE = "服务暂时不可用，请重试。"
BAD_SLOT = "请填写姓名、日期和有效的起止时间。"
DENIED = "管理码或预约码不正确。"
STALE = "预约已更新，请刷新后重试。"


class BookingError(ValueError):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def public_name(name):
    name = " ".join(name.split())
    return "—" if re.search(r"@|\d(?:[ ()+.\-]*\d){6}", name) else name


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def utc_now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds")


def next_month(day, delta):
    year, index = divmod(day.year * 12 + day.month - 1 + delta, 12)
    return dt.date(year, index + 1, 1)


def slot(v, devices):
    device, day, start, end = (v.get(k) for k in ("device", "day", "start", "end"))
    if not (isinstance(device, str) and device in devices and matches(DAY, day)
            and matches(TIME, start) and matches(TIME, end) and start < end):
        raise BookingError(400, BAD_SLOT)
    try:
        dt.date.fromisoformat(day)
    except ValueError:
        raise BookingError(400, BAD_SLOT) from None
    return {"device": device, "day": day, "start": start, "end": end}

def details(v, devices, allow_empty_phone=False):
    out = slot(v, devices)
    for key, maximum in (("owner", 80), ("location", 120), ("notes", 1000)):
        value = v.get(key)
        if not isinstance(value, str) or len(value) > maximum or "\x00" in value:
            raise BookingError(400, "预约信息格式有误。")
        out[key] = value.strip()
    if not out["owner"]:
        raise BookingError(400, BAD_SLOT)
    phone = v.get("phone")
    if isinstance(phone, str):
        phone = phone.strip()
    if allow_empty_phone and (phone is None or phone == ""):
        phone = None
    elif (not isinstance(phone, str) or not re.fullmatch(r"[+0-9() .-]{3,40}", phone)
            or len(re.findall(r"[0-9]", phone)) < 3):
        raise BookingError(400, "请填写有效的电话号码，可包含国际区号。")
    return {**out, "phone": phone}



def validate_import_records(records, devices):
    """Validate an entire frozen snapshot without creating a database or calling Graph."""
    if not isinstance(records, list):
        raise ValueError("Invalid legacy record list")
    ids = set()
    slots = {}
    for row in records:
        if not isinstance(row, dict):
            raise ValueError("Invalid legacy record")
        booking_id, revision, verifier = row.get("id"), row.get("revision"), row.get("verifier")
        if (not matches(IDENTIFIER, booking_id) or booking_id in ids or type(revision) is not int
                or revision < 1 or revision >= 2 ** 63 or not isinstance(verifier, str)
                or not re.fullmatch(r"[0-9a-f]{64}", verifier)):
            raise ValueError("Invalid legacy record")
        body = details(row, devices, allow_empty_phone=True)
        if any(key not in row or row[key] != value for key, value in body.items()):
            raise ValueError("Legacy fields require normalization; confirm the source export")
        ids.add(booking_id)
        slots.setdefault((body["device"], body["day"]), []).append((body["start"], body["end"]))
    for intervals in slots.values():
        intervals.sort()
        if any(before[1] > after[0] for before, after in zip(intervals, intervals[1:])):
            raise ValueError("Overlapping source bookings")
    return len(ids)


class BookingService:
    def __init__(self, db_path, graph, mapping, secret, admin_pin, readonly=False):
        if (not isinstance(secret, str) or len(secret) < 16 or not matches(PIN, admin_pin)
                or not mapping or any(not isinstance(v, str) or not v for v in mapping.values())
                or len(set(mapping.values())) != len(mapping)):
            raise ValueError("Invalid booking configuration")
        self.db_path = os.fspath(db_path)
        self.graph = graph
        self.mapping = dict(mapping)
        self.secret = secret.encode()
        self.admin_pin = admin_pin
        self.readonly = readonly
        # Limit initial file permissions even when invoked independently of the launcher.
        fd = os.open(self.db_path, os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
        with self._db() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS reservations (
                    id TEXT PRIMARY KEY, body TEXT, verifier TEXT NOT NULL,
                    revision INTEGER NOT NULL, event_id TEXT, pending_action TEXT,
                    pending_body TEXT, dispatched INTEGER NOT NULL DEFAULT 0,
                    imported INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS holds (
                    booking_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
                    stage TEXT NOT NULL, device TEXT NOT NULL, day TEXT NOT NULL,
                    start TEXT NOT NULL, end TEXT NOT NULL, owner TEXT NOT NULL,
                    PRIMARY KEY(booking_id,stage)
                );
                CREATE INDEX IF NOT EXISTS holds_by_slot ON holds(device, day, start);
                CREATE TABLE IF NOT EXISTS limits (
                    key TEXT PRIMARY KEY, expires INTEGER NOT NULL, count INTEGER NOT NULL
                );
            """)

    @contextlib.contextmanager
    def _db(self, write=False):
        with contextlib.closing(sqlite3.connect(self.db_path, timeout=10, isolation_level=None)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            if write:
                db.execute("BEGIN IMMEDIATE")
            try:
                yield db
            except BaseException:
                if write:
                    db.rollback()
                raise
            else:
                if write:
                    db.commit()

    @contextlib.contextmanager
    def _device_lock(self, device):
        # The process or OS releases this advisory lock on crash. Only the SQLite
        # intent persists until a worker reconciles it against Graph.
        suffix = hashlib.sha256(device.encode()).hexdigest()[:16]
        fd = os.open(self.db_path + "." + suffix + ".lock", os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)

    def _sign(self, value):
        return hmac.new(self.secret, value.encode(), hashlib.sha256).hexdigest()

    def _limit(self, key, maximum):
        now = int(time.time())
        signature = self._sign("limit:" + key)
        with self._db(write=True) as db:
            db.execute("DELETE FROM limits WHERE expires<=?", (now,))
            current = db.execute("SELECT count FROM limits WHERE key=?", (signature,)).fetchone()
            if current is not None and current["count"] >= maximum:
                raise BookingError(429, "尝试过于频繁，请在 15 分钟后重试。")
            db.execute("""INSERT INTO limits VALUES(?,?,1)
                       ON CONFLICT(key) DO UPDATE SET count=count+1""", (signature, now + 900))

    @staticmethod
    def _get(db, booking_id):
        return db.execute("SELECT * FROM reservations WHERE id=?", (booking_id,)).fetchone()

    @staticmethod
    def _hold(db, booking_id, stage, body):
        existing = db.execute("""SELECT 1 FROM holds WHERE device=? AND day=?
                              AND start<? AND end>? AND booking_id<>? LIMIT 1""",
                              (body["device"], body["day"], body["end"], body["start"], booking_id)).fetchone()
        if existing:
            raise BookingError(409, BUSY)
        db.execute("INSERT INTO holds VALUES(?,?,?,?,?,?,?)", (
            booking_id, stage, body["device"], body["day"], body["start"], body["end"],
            public_name(body["owner"])))

    def _login(self, v, caller):
        pin = v.get("pin")
        if not matches(PIN, pin):
            raise BookingError(400, "请输入 4 位数字码。")
        self._limit("auth:" + caller, 12)
        scope = "admin"
        if v["action"] == "admin-login":
            self._limit("target:admin", 30)
            valid = hmac.compare_digest(self.admin_pin, pin)
        else:
            scope = v.get("id")
            with self._db() as db:
                if "id" not in v:
                    fields = slot(v, self.mapping)
                    item = db.execute("""SELECT booking_id FROM holds WHERE device=:device AND day=:day
                                      AND start=:start AND end=:end LIMIT 1""", fields).fetchone()
                    scope = item["booking_id"] if item else None
                if not matches(IDENTIFIER, scope):
                    raise BookingError(403, DENIED)
                row = self._get(db, scope)
            self._limit("target:" + scope, 12)
            valid = row is not None and hmac.compare_digest(row["verifier"], self._sign("pin:" + scope + ":" + pin))
        if not valid:
            raise BookingError(403, DENIED)
        claims = f"{scope}.{int(time.time()) + 900}"
        result = {"token": claims + "." + self._sign("session:" + claims)}
        if scope != "admin":
            result["id"] = scope
        return result

    def _session(self, token):
        parts = token.split(".") if isinstance(token, str) else []
        if (len(parts) == 3 and (parts[0] == "admin" or matches(IDENTIFIER, parts[0]))
                and re.fullmatch(r"[0-9]{1,12}", parts[1]) and re.fullmatch("[0-9a-f]{64}", parts[2])
                and int(parts[1]) > time.time()
                and hmac.compare_digest(parts[2], self._sign("session:" + ".".join(parts[:2])))):
            return parts[0]
        raise BookingError(403, "请重新验证管理码或预约码。")

    @staticmethod
    def _managed(row):
        if row is None:
            raise BookingError(404, "这条预约已取消。")
        if row["pending_action"]:
            raise BookingError(503, UNAVAILABLE)
        return {**json.loads(row["body"]), "id": row["id"], "revision": row["revision"]}

    @staticmethod
    def _month(value):
        if not matches(MONTH, value):
            raise BookingError(400, "请选择设备和月份。")
        try:
            first = dt.date.fromisoformat(value + "-01")
        except ValueError:
            raise BookingError(400, "请选择设备和月份。") from None
        return first, first.replace(day=calendar.monthrange(first.year, first.month)[1])

    def _calendar(self, v):
        if "device" in v and (not isinstance(v["device"], str) or v["device"] not in self.mapping):
            raise BookingError(400, "请选择设备和月份。")
        if "month" in v:
            first, last = self._month(v["month"])
        else:
            today = dt.datetime.now(BEIJING).date()
            first, last = next_month(today, -1), next_month(today, 7) - dt.timedelta(days=1)
        result = {}
        for device in ([v["device"]] if "device" in v else self.mapping):
            slots = {}
            for item in self.graph.availability(device, first.isoformat(), last.isoformat()):
                key = (item["day"], item["start"], item["end"])
                slots[key] = public_name(item.get("owner") or "") if item.get("booking_id") else ""
            with self._db() as db:
                holds = db.execute("""SELECT day,start,end,owner FROM holds WHERE device=?
                                   AND day BETWEEN ? AND ? ORDER BY stage""",
                                   (device, first.isoformat(), last.isoformat()))
                for item in holds:
                    slots[(item["day"], item["start"], item["end"])] = item["owner"]
            days = {}
            for (day, start, end), name in sorted(slots.items()):
                days.setdefault(day, []).append([start, end, name])
            result[device] = days
        return {"version": 2, "updatedAt": utc_now(), "firstMonth": first.isoformat()[:7],
                "lastMonth": last.isoformat()[:7], "devices": result}

    def _list(self, month):
        first, last = self._month(month)
        with self._db() as db:
            rows = db.execute("""SELECT r.* FROM reservations r JOIN holds h ON h.booking_id=r.id
                              WHERE h.stage='active' AND r.pending_action IS NULL AND h.day BETWEEN ? AND ?
                              ORDER BY h.day,h.start,h.device""", (first.isoformat(), last.isoformat()))
            return {"items": [self._managed(row) for row in rows]}

    @staticmethod
    def _undo(db, booking_id, action):
        if action == "create":
            db.execute("DELETE FROM reservations WHERE id=?", (booking_id,))
        else:
            db.execute("DELETE FROM holds WHERE booking_id=? AND stage='next'", (booking_id,))
            db.execute("""UPDATE reservations SET pending_action=NULL,pending_body=NULL,dispatched=0
                       WHERE id=?""", (booking_id,))

    def _publish(self, booking_id):
        """Caller owns the device lock. No SQLite transaction is held during network calls."""
        with self._db() as db:
            state = self._get(db, booking_id)
        if not state or not state["pending_action"]:
            return
        action = state["pending_action"]
        body = json.loads(state["pending_body"])
        if action != "cancel":
            events = self.graph.availability(body["device"], body["day"], body["day"])
            overlapping = [e for e in events if e["day"] == body["day"] and
                           e["start"] < body["end"] and e["end"] > body["start"]]
            already_applied = any(e.get("booking_id") == booking_id and e["start"] == body["start"]
                                  and e["end"] == body["end"] for e in overlapping)
            if not already_applied and any(e.get("booking_id") != booking_id for e in overlapping):
                if state["dispatched"]:
                    # A previous attempt may still complete. Keep both holds and never
                    # replay a write into a newly occupied external Outlook interval.
                    raise BookingError(503, UNAVAILABLE)
                if not state["imported"] or action != "create":
                    with self._db(write=True) as db:
                        self._undo(db, booking_id, action)
                raise BookingError(409, BUSY)

        # Once dispatch starts there can be a committed remote result even on timeout.
        # Replay uses the same UUID; do not release either hold until Graph confirms.
        with self._db(write=True) as db:
            db.execute("UPDATE reservations SET dispatched=1 WHERE id=?", (booking_id,))
        try:
            event_id = self.graph.apply(action, booking_id, body, state["event_id"])
        except Exception as error:
            code = getattr(error, "status", None)
            rejected = (isinstance(code, int) and 400 <= code < 500 and
                        not getattr(error, "ambiguous", True) and not getattr(error, "retryable", True))
            missing_edit = action == "edit" and rejected and code == 404
            if rejected and (not state["dispatched"] or missing_edit) and not (state["imported"] and action == "create"):
                # An unambiguously rejected new change can be retried via the UI.
                # In particular, a manually deleted Outlook event remains cancellable
                # by its owner through the website, which releases the local hold.
                with self._db(write=True) as db:
                    self._undo(db, booking_id, action)
            raise
        if action != "cancel" and (not isinstance(event_id, str) or not event_id):
            raise RuntimeError("Graph did not confirm an event ID")
        with self._db(write=True) as db:
            if action == "cancel":
                db.execute("DELETE FROM reservations WHERE id=?", (booking_id,))
            else:
                db.execute("DELETE FROM holds WHERE booking_id=? AND stage='active'", (booking_id,))
                db.execute("UPDATE holds SET stage='active' WHERE booking_id=? AND stage='next'", (booking_id,))
                db.execute("""UPDATE reservations SET body=pending_body,event_id=?,revision=revision+?,
                           pending_action=NULL,pending_body=NULL,dispatched=0 WHERE id=?""",
                           (event_id, int(action == "edit"), booking_id))

    def reconcile(self):
        """Replay outstanding writes, including imported legacy bookings. Return remaining work."""
        with self._db() as db:
            pending = db.execute("""SELECT id,json_extract(pending_body,'$.device') AS device
                                 FROM reservations WHERE pending_action IS NOT NULL ORDER BY rowid""").fetchall()
        for item in pending:
            try:
                with self._device_lock(item["device"]):
                    self._publish(item["id"])
            except Exception as error:
                LOG.warning("Pending Outlook operation deferred (%s)", type(error).__name__)
        with self._db() as db:
            return db.execute("SELECT count(*) FROM reservations WHERE pending_action IS NOT NULL").fetchone()[0]

    def _mutate(self, v):
        action = v["action"]
        if action == "create":
            body = details(v, self.mapping)
            device = body["device"]
            booking_id = str(uuid.uuid4())
        else:
            booking_id = v["id"]
            with self._db() as db:
                prior = self._managed(self._get(db, booking_id))
            device = prior["device"]
        with self._device_lock(device):
            with self._db(write=True) as db:
                if action == "create":
                    verifier = self._sign("pin:" + booking_id + ":" + v["pin"])
                    db.execute("""INSERT INTO reservations(id,verifier,revision,pending_action,pending_body)
                               VALUES(?,?,1,'create',?)""", (booking_id, verifier, encode(body)))
                else:
                    prior = self._managed(self._get(db, booking_id))
                    if type(v.get("revision")) is not int or v["revision"] != prior["revision"]:
                        raise BookingError(409, STALE)
                    if action == "cancel":
                        body = details(prior, self.mapping, allow_empty_phone=True)
                    else:
                        body = details({**v, "device": device}, self.mapping, allow_empty_phone=prior["phone"] is None)
                    db.execute("UPDATE reservations SET pending_action=?,pending_body=? WHERE id=?",
                               (action, encode(body), booking_id))
                if action != "cancel":
                    self._hold(db, booking_id, "next", body)
            self._publish(booking_id)
        return {"id": booking_id, "confirmedAt": utc_now()}

    def handle(self, payload, caller):
        try:
            if not isinstance(payload, dict) or len(encode(payload).encode()) > 10000:
                raise BookingError(400, "请求格式错误。")
            action = payload.get("action")
            if action == "calendar":
                return 200, self._calendar(payload)
            if action in ("unlock", "admin-login"):
                return 200, self._login(payload, caller)
            if action not in ("create", "edit", "cancel", "list", "read"):
                raise BookingError(400, "未知操作。")
            if action in ("create", "edit", "cancel") and self.readonly:
                raise BookingError(503, "预约服务暂时只读，请稍后再试。")
            if action == "create":
                if not matches(PIN, payload.get("pin")):
                    raise BookingError(400, "请输入 4 位数字预约码。")
                self._limit("new:" + caller, 40)
                return 201, self._mutate(payload)
            scope = self._session(payload.get("token"))
            if scope == "admin" and action == "list":
                return 200, self._list(payload.get("month"))
            if not matches(IDENTIFIER, payload.get("id")) or scope not in ("admin", payload["id"]):
                raise BookingError(403, "此码不能管理该预约。")
            if action == "read":
                with self._db() as db:
                    return 200, self._managed(self._get(db, payload["id"]))
            if action in ("edit", "cancel"):
                return 200, self._mutate(payload)
            raise BookingError(403, "此码不能管理该预约。")
        except BookingError as error:
            return error.status, {"error": str(error)}
        except Exception as error:
            LOG.warning("Outlook booking request unavailable (%s)", type(error).__name__)
            return 503, {"error": UNAVAILABLE}

    def _import(self, rows, verify):
        if not self.readonly:
            raise ValueError("Use a read-only service object for migration")
        expected_count = validate_import_records(rows, self.mapping)
        with self._db(write=not verify) as db:
            for row in rows:
                booking_id, revision, verifier = row.get("id"), row.get("revision"), row.get("verifier")
                body = details(row, self.mapping, allow_empty_phone=True)
                packed = encode(body)
                existing = self._get(db, booking_id)
                if existing is not None:
                    pending_import = existing["pending_action"] == "create" and existing["imported"]
                    confirmed_import = existing["pending_action"] is None and existing["event_id"] and existing["imported"]
                    if (existing["revision"] != revision or existing["verifier"] != verifier or
                            (not (confirmed_import and existing["body"] == packed)
                             and not (not verify and pending_import and existing["pending_body"] == packed))):
                        raise ValueError("Legacy record differs or has not been published")
                elif verify:
                    raise ValueError("Legacy record missing")
                else:
                    db.execute("""INSERT INTO reservations(id,revision,verifier,pending_action,pending_body,imported)
                               VALUES(?,?,?,'create',?,1)""", (booking_id, revision, verifier, packed))
                    self._hold(db, booking_id, "next", body)
            if expected_count != db.execute("SELECT count(*) FROM reservations").fetchone()[0]:
                raise ValueError("Unexpected records in migration target")
        return expected_count

    def import_records(self, records):
        """Queue verified legacy rows without exposing or resetting their PIN verifiers."""
        return self._import(records, verify=False)

    def verify_imported(self, records):
        """Require an exact match, including completion of every imported Graph write."""
        return self._import(records, verify=True)
