#!/usr/bin/env python3
"""
Starts Simple PDF highlights locally on your computer.

This file starts a small local web server and opens the app in your browser.
Your PDFs are not sent to an external server.
"""
from __future__ import annotations

import contextlib
import functools
import http.server
import json
import mimetypes
import os
import socket
import socketserver
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import uuid
import webbrowser
from pathlib import Path

APP_FILE = "simple-pdf-highlights.html"
APP_ALIASES = {"/", "/index.html", "/pdf-retter.html", "/pdf-retter", "/simple-pdf-highlights", "/simple-pdf-highlights/"}
HOST = "127.0.0.1"
SELECTED_FILES: dict[str, Path] = {}
LAST_SAVED_PATH: Path | None = None
_SHUTDOWN_REQUESTED = False

CONFIG_DIR = Path(os.environ.get("APPDATA") or Path.home()) / "Simple PDF highlights"
CONFIG_FILE = CONFIG_DIR / "settings.json"


def json_bytes(data: dict) -> bytes:
    return json.dumps(data, ensure_ascii=False).encode("utf-8")


def load_settings() -> dict:
    try:
        if CONFIG_FILE.exists():
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def save_settings(settings: dict) -> None:
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        CONFIG_FILE.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def get_last_directory() -> Path | None:
    value = load_settings().get("lastDirectory")
    if not value:
        return None
    path = Path(value)
    return path if path.exists() else None


def set_last_directory(path: Path) -> None:
    settings = load_settings()
    settings["lastDirectory"] = str(path)
    save_settings(settings)


def make_highlighted_path(original: Path) -> Path:
    suffix = original.suffix or ".pdf"
    base = original.with_suffix("")
    candidate = base.with_name(base.name + "_highlighted").with_suffix(suffix)
    if not candidate.exists():
        return candidate
    for number in range(2, 1000):
        candidate = base.with_name(f"{base.name}_highlighted_{number}").with_suffix(suffix)
        if not candidate.exists():
            return candidate
    raise RuntimeError("Could not find an available filename for the highlighted PDF.")


def pick_pdf_file() -> Path | None:
    try:
        import tkinter as tk
        from tkinter import filedialog
    except Exception as exc:
        raise RuntimeError(f"Could not start the file picker: {exc}") from exc

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        kwargs = {
            "title": "Open PDF",
            "filetypes": [("PDF files", "*.pdf"), ("All files", "*.*")],
        }
        last_directory = get_last_directory()
        if last_directory:
            kwargs["initialdir"] = str(last_directory)
        filename = filedialog.askopenfilename(**kwargs)
    finally:
        root.destroy()

    if not filename:
        return None
    path = Path(filename).resolve()
    if not path.exists() or path.suffix.lower() != ".pdf":
        raise RuntimeError("You did not choose a valid PDF file.")
    set_last_directory(path.parent)
    return path


def open_folder_for(path: Path) -> None:
    path = path.resolve()
    target = path if path.is_dir() else path.parent
    if sys.platform.startswith("win"):
        if path.exists() and path.is_file():
            subprocess.Popen(["explorer", f"/select,{path}"])
        else:
            subprocess.Popen(["explorer", str(target)])
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(target)])
    else:
        subprocess.Popen(["xdg-open", str(target)])


class PdfRetterHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        return

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, data: dict, status: int = 200) -> None:
        payload = json_bytes(data)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802 - inherited API
        global LAST_SAVED_PATH, _SHUTDOWN_REQUESTED
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        # Be forgiving about old URLs/bookmarks and the root URL. Earlier builds
        # used different HTML filenames, so a browser tab could request an old
        # path and show Python's plain 404 page. Serve the app for those paths.
        if path in APP_ALIASES:
            self.path = "/" + APP_FILE
            return super().do_GET()

        if path == "/api/health":
            self.send_json({"ok": True, "app": "simple-pdf-highlights", "canSaveNextToOriginal": True})
            return

        if path == "/api/pick-pdf":
            try:
                picked = pick_pdf_file()
                if picked is None:
                    self.send_json({"ok": False, "cancelled": True})
                    return
                file_id = uuid.uuid4().hex
                SELECTED_FILES[file_id] = picked
                self.send_json({
                    "ok": True,
                    "id": file_id,
                    "name": picked.name,
                    "pathLabel": str(picked.parent),
                    "size": picked.stat().st_size,
                })
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/open-folder":
            try:
                file_id = (query.get("id") or [""])[0]
                requested = (query.get("path") or [""])[0]
                target: Path | None = None
                if requested == "last-saved" and LAST_SAVED_PATH:
                    target = LAST_SAVED_PATH
                elif file_id and file_id in SELECTED_FILES:
                    target = SELECTED_FILES[file_id]
                elif LAST_SAVED_PATH:
                    target = LAST_SAVED_PATH
                if not target:
                    raise RuntimeError("No folder is available yet.")
                open_folder_for(target)
                self.send_json({"ok": True})
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/shutdown":
            self.send_json({"ok": True})
            _SHUTDOWN_REQUESTED = True
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        if path.startswith("/api/pdf/"):
            file_id = path.rsplit("/", 1)[-1]
            pdf_path = SELECTED_FILES.get(file_id)
            if not pdf_path or not pdf_path.exists():
                self.send_json({"ok": False, "error": "The selected PDF could not be found anymore."}, status=404)
                return
            try:
                payload = pdf_path.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Content-Disposition", f'inline; filename="{pdf_path.name}"')
                self.end_headers()
                self.wfile.write(payload)
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=500)
            return

        return super().do_GET()

    def do_POST(self) -> None:  # noqa: N802 - inherited API
        global LAST_SAVED_PATH, _SHUTDOWN_REQUESTED
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/api/shutdown":
            self.send_json({"ok": True})
            _SHUTDOWN_REQUESTED = True
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        if path in {"/api/save-pdf", "/api/save-copy", "/api/save-original"}:
            file_id = (query.get("id") or [""])[0]
            original = SELECTED_FILES.get(file_id)
            if not original:
                self.send_json({"ok": False, "error": "The original file was not opened through the local file picker."}, status=400)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0:
                    raise RuntimeError("Received no PDF data.")
                payload = self.rfile.read(length)
                if path == "/api/save-original":
                    target = original
                else:
                    target = make_highlighted_path(original)
                target.write_bytes(payload)
                LAST_SAVED_PATH = target
                set_last_directory(target.parent)
                self.send_json({"ok": True, "name": target.name, "path": str(target), "overwroteOriginal": path == "/api/save-original"})
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=500)
            return

        self.send_json({"ok": False, "error": "Unknown endpoint."}, status=404)


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def find_free_port(preferred: int = 8000) -> int:
    for port in [preferred, 8001, 8002, 8003, 8004, 8005, 8010, 8020]:
        with contextlib.closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((HOST, port))
            except OSError:
                continue
            return port

    with contextlib.closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sock:
        sock.bind((HOST, 0))
        return int(sock.getsockname()[1])


def wait_for_enter() -> None:
    if "pythonw" in Path(sys.executable).name.lower():
        return
    try:
        input("Press Enter to close this window...")
    except Exception:
        pass


def main() -> int:
    app_dir = Path(__file__).resolve().parent
    app_path = app_dir / APP_FILE
    quiet = "--quiet" in sys.argv or "pythonw" in Path(sys.executable).name.lower()

    if not quiet:
        print("Simple PDF highlights v18")
        print("=========================")
        print()
        print(f"Folder: {app_dir}")

    if not app_path.exists():
        if not quiet:
            print()
            print(f"Could not find {APP_FILE} in the same folder as the start file.")
            print("Extract the whole ZIP file first, then start from the extracted folder.")
            wait_for_enter()
        return 1

    os.chdir(app_dir)
    port = find_free_port(8000)
    url = f"http://{HOST}:{port}/{APP_FILE}?v=18&run={uuid.uuid4().hex[:8]}"

    handler = functools.partial(PdfRetterHandler, directory=str(app_dir))

    try:
        with ReusableTCPServer((HOST, port), handler) as httpd:
            if not quiet:
                print()
                print("Starting local server...")
                print(f"Opening browser: {url}")
                print()
                print("Use Open PDF in the browser to open and save local files.")
                print("Keep this window open while using Simple PDF highlights.")
                print("Exit by closing this window, or press Ctrl+C here.")
                print()

            def open_browser() -> None:
                time.sleep(0.8)
                ok = webbrowser.open(url, new=2)
                if not ok and not quiet:
                    print("Could not open the browser automatically.")
                    print(f"Copy this address into your browser: {url}")

            threading.Thread(target=open_browser, daemon=True).start()
            httpd.serve_forever()
    except KeyboardInterrupt:
        if not quiet:
            print("\nClosing Simple PDF highlights.")
        return 0
    except OSError as exc:
        if not quiet:
            print()
            print(f"Could not start the local server: {exc}")
            wait_for_enter()
        return 1

    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except BaseException:
        if "pythonw" not in Path(sys.executable).name.lower():
            print()
            print("Unexpected startup error:")
            traceback.print_exc()
            print()
            wait_for_enter()
        raise SystemExit(1)
