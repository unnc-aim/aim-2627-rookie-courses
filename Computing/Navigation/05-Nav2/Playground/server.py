#!/usr/bin/env python3
"""Zero-dependency offline HTTP server fallback for AIMROBOTICS 3D Navigation Playground."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import webbrowser

ROOT = Path(__file__).resolve().parent


class PlaygroundHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".bin": "application/octet-stream",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".png": "image/png",
        ".svg": "image/svg+xml",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    handler = partial(PlaygroundHandler, directory=str(ROOT))
    server = None
    port = 8765
    for p in range(8765, 8785):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), handler)
            port = p
            break
        except OSError:
            continue
    if server is None:
        print("[ERROR] Ports 8765-8784 are all in use.")
        sys.exit(1)

    url = f"http://127.0.0.1:{port}/"
    print("====================================================")
    print("  AIMROBOTICS 3D Navigation Playground Ready!")
    print("  URL:", url)
    print("  Press Ctrl+C to stop.")
    print("====================================================")
    if "--no-open" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
