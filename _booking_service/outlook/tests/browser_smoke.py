"""Optional 14-page offline Chromium booking smoke test, run from the repository root.

Prerequisites: Node, OpenSSL, Python and the following packages:
    npm install --no-save --package-lock=false liquidjs@10 yaml@2
    python -m pip install playwright
    python -m playwright install chromium
    python _booking_service/outlook/tests/browser_smoke.py

MAGS_CHROMIUM can point to an already installed Chromium executable.
MAGS_SITE_ROOT can select an alternative checkout of the website.
"""

import json
import os
import shutil
import ssl
import subprocess
import tempfile
import threading
from contextlib import ExitStack
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_end_to_end import BookingService, CALENDARS, DUMMY_TOKEN, GraphClient, GraphMailbox, make_server


class StaticHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_tls(server, tls, cleanup):
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cleanup.callback(server.server_close)
    cleanup.callback(server.shutdown)
    return f"https://127.0.0.1:{server.server_port}"


def book_and_read(page, reader, origin, device, links, language):
    english = language == "en"
    page.goto(origin + "/" + links[language])
    expect(page.locator("#mags-booking")).to_have_attribute("data-device", device)
    expect(page.locator("#bk-snapshot")).to_contain_text("Calendar checked" if english else "日历读取于")
    page.locator("#bk-next").click()
    month = page.locator("#bk-month").input_value()
    name = device + (" English" if english else " 同学")
    fields = dict(day=month + ("-21" if english else "-22"), start="12:00", end="13:00",
                  owner=name, phone="18800000000", pin="3109")
    form = page.locator("#bk-new")
    for key, value in fields.items():
        form.locator(f"[name={key}]").fill(value)
    form.locator("[type=submit]").click()
    expect(page.locator("#bk-receipt")).to_contain_text("Booking confirmed" if english else "预约成功")
    reader.goto(origin + "/" + links["zh-CN" if english else "en"])
    reader.locator("#bk-month").fill(month)
    expect(reader.locator("#bk-calendar")).to_contain_text(name)
    expect(reader.locator("#bk-slots")).to_contain_text(name)


def main():
    tests = Path(__file__).resolve().parent
    site = Path(os.environ.get("MAGS_SITE_ROOT", tests.parents[2])).resolve()
    with tempfile.TemporaryDirectory() as work, ExitStack() as cleanup:
        tmp = Path(work)
        public = tmp / "public"
        for asset in ["assets/js/equipment-bookings-v1.js", "assets/css/booking-calendar.css"]:
            destination = public / asset
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(site / asset, destination)
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", str(tmp / "key"), "-out", str(tmp / "cert"), "-days", "1",
                        "-subj", "/CN=localhost"], check=True, capture_output=True)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(tmp / "cert", tmp / "key")
        static = ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticHandler, directory=public))
        origin = start_tls(static, tls, cleanup)
        graph = GraphClient(lambda: DUMMY_TOKEN, CALENDARS)
        mailbox = GraphMailbox(CALENDARS.values())
        graph._opener = mailbox
        service = BookingService(str(tmp / "db.sqlite"), graph, CALENDARS, "dummy-test-secret-" * 3, "7777")
        endpoint = start_tls(make_server(("127.0.0.1", 0), service, origin), tls, cleanup) + "/v1/bookings"
        result = subprocess.run(["node", tests / "render_browser_pages.cjs", site, public, endpoint],
                                check=True, capture_output=True, text=True)
        manifest = json.loads(result.stdout)
        assert set(manifest) == set(CALENDARS)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("MAGS_CHROMIUM"))
            writer, reader = [browser.new_context(ignore_https_errors=True).new_page() for _ in range(2)]
            denied = []

            def local_requests_only(route):
                url = route.request.url
                if url.startswith(origin + "/") or url == endpoint:
                    route.continue_()
                else:
                    denied.append(url)
                    route.abort()

            for page in (writer, reader):
                page.route("**/*", local_requests_only)
            for device, links in manifest.items():
                assert set(links) == {"en", "zh-CN"}
                book_and_read(writer, reader, origin, device, links, "zh-CN")
                book_and_read(reader, writer, origin, device, links, "en")
                assert len(mailbox.events[CALENDARS[device]]) == 2
            assert not denied, denied
            print(f"PASS: Chromium {browser.version}, seven instruments × two languages, "
                  "cross-profile public grid and summary, isolated Graph fixture.")
            browser.close()


if __name__ == "__main__":
    main()
