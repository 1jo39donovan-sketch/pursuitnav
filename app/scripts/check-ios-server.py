"""A stand-in for the BlueRoute server, for the iOS check. It has one made-up
place and nothing else. When the app asks for the places file and already has
one, the file's backup mark is taken off before the answer, so the check can
see that the app's own save puts it back.
  python3 check-ios-server.py <port> <check-ios-backup program> <the app's places.txt>
"""
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

port, tool, places = int(sys.argv[1]), sys.argv[2], sys.argv[3]
served = 0


class Handler(BaseHTTPRequestHandler):
    def answer(self, status, kind, body):
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        global served
        if self.path != "/v1/places-data":
            return self.answer(404, "application/json", b'{"error":"not found"}')
        if os.path.exists(places):
            print("mark", subprocess.run([tool, "clear", places], capture_output=True, text=True).stdout.strip(), flush=True)
        served += 1
        body = f"#blueroute-places v1 2026-12-{served:02d} 1\nTest Place||Cafe|food|0|5154600|-10500|\n"
        self.answer(200, "text/plain", body.encode())
        print("served copy", served, flush=True)

    do_POST = do_PUT = do_DELETE = do_GET

    def log_message(self, *args):
        pass


HTTPServer(("127.0.0.1", port), Handler).serve_forever()
