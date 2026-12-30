#!/usr/bin/env python3
"""Serve the frontend and forward API requests to the local Spring Boot service."""

import argparse
from functools import partial
from http.client import HTTPConnection, HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class FrontendHandler(SimpleHTTPRequestHandler):
    pages = {
        "/business": "/console.html",
        "/business/register": "/console.html",
        "/admin": "/console.html",
        "/journey": "/journey.html",
    }

    def __init__(self, *args, api_port, directory):
        self.api_port = api_port
        super().__init__(*args, directory=directory)

    def do_GET(self):
        if urlsplit(self.path).path.startswith("/api/v1/"):
            self.proxy_api()
            return
        self.serve_page(super().do_GET)

    def do_HEAD(self):
        if urlsplit(self.path).path.startswith("/api/v1/"):
            self.proxy_api()
            return
        self.serve_page(super().do_HEAD)

    def serve_page(self, serve):
        path = urlsplit(self.path).path.rstrip("/")
        self.path = self.pages.get(path, self.path)
        # Always serve the current local build after a design change.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        serve()

    def end_headers(self):
        if not urlsplit(self.path).path.startswith("/api/v1/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        if urlsplit(self.path).path.startswith("/api/v1/"):
            self.proxy_api()
        else:
            self.send_error(405)

    def proxy_api(self):
        headers = {
            name: self.headers[name]
            for name in ("Authorization", "Content-Type", "Accept", "If-None-Match")
            if name in self.headers
        }
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length else None
        backend = HTTPConnection("127.0.0.1", self.api_port, timeout=20)
        try:
            backend.request(self.command, self.path, body=body, headers=headers)
            response = backend.getresponse()
            payload = response.read()
            self.send_response(response.status)
            for name in ("Content-Type", "Content-Disposition", "Cache-Control", "ETag"):
                if response.getheader(name):
                    self.send_header(name, response.getheader(name))
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)
        except (OSError, HTTPException):
            payload = b'{"error":"Local Laundora API is unavailable. Start the Spring Boot backend."}'
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)
        finally:
            backend.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--api-port", type=int, default=8081)
    args = parser.parse_args()
    directory = Path(__file__).resolve().parent / "dist"
    if not (directory / "console.html").is_file():
        parser.exit(1, "Build the frontend first with ./build-netlify.sh --local\n")
    handler = partial(FrontendHandler, api_port=args.api_port, directory=directory)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Laundora frontend: http://127.0.0.1:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
