"""Dual-origin (+ unmatched loopback host) local HTTP server for MustPaste tests.

Serves `test-suite/` on:
  - 127.0.0.1:<main_port>      (primary origin)
  - 127.0.0.1:<cross_port>     (cross-origin iframe origin — different port)
  - 127.0.0.2:<unmatched_port> (distinct loopback host for zero-injection rule tests)
"""

from __future__ import annotations

import argparse
import functools
import http.server
import pathlib
import threading

SUITE_DIR = pathlib.Path(__file__).resolve().parent


class _NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        if getattr(self.server, "verbose", False):
            super().log_message(format, *args)


class DualOriginTestServer:
    """Context manager running main-origin, cross-origin, and unmatched-host HTTP servers."""

    def __init__(
        self,
        main_port: int = 8765,
        cross_port: int = 8766,
        unmatched_port: int = 8767,
        directory: pathlib.Path = SUITE_DIR,
        verbose: bool = False,
    ) -> None:
        self._requested_main_port = main_port
        self._requested_cross_port = cross_port
        self._requested_unmatched_port = unmatched_port
        self._directory = str(directory)
        self._verbose = verbose
        self.main_server: http.server.ThreadingHTTPServer | None = None
        self.cross_server: http.server.ThreadingHTTPServer | None = None
        self.unmatched_server: http.server.ThreadingHTTPServer | None = None
        self._threads: list[threading.Thread] = []

    @property
    def main_port(self) -> int:
        assert self.main_server is not None
        return int(self.main_server.server_address[1])

    @property
    def cross_port(self) -> int:
        assert self.cross_server is not None
        return int(self.cross_server.server_address[1])

    @property
    def unmatched_port(self) -> int:
        assert self.unmatched_server is not None
        return int(self.unmatched_server.server_address[1])

    @property
    def main_url(self) -> str:
        return f"http://127.0.0.1:{self.main_port}"

    @property
    def cross_url(self) -> str:
        return f"http://127.0.0.1:{self.cross_port}"

    @property
    def unmatched_url(self) -> str:
        return f"http://127.0.0.2:{self.unmatched_port}"

    @property
    def index_url(self) -> str:
        return f"{self.main_url}/?crossPort={self.cross_port}"

    @property
    def unmatched_index_url(self) -> str:
        return f"{self.unmatched_url}/?crossPort={self.cross_port}"

    def start(self) -> DualOriginTestServer:
        handler_cls = functools.partial(_NoCacheHandler, directory=self._directory)
        self.main_server = http.server.ThreadingHTTPServer(
            ("127.0.0.1", self._requested_main_port), handler_cls
        )
        self.cross_server = http.server.ThreadingHTTPServer(
            ("127.0.0.1", self._requested_cross_port), handler_cls
        )
        self.unmatched_server = http.server.ThreadingHTTPServer(
            ("127.0.0.2", self._requested_unmatched_port), handler_cls
        )
        for srv in (self.main_server, self.cross_server, self.unmatched_server):
            srv.verbose = self._verbose  # type: ignore[attr-defined]

        for srv, name in (
            (self.main_server, "mustpaste-main-http"),
            (self.cross_server, "mustpaste-cross-http"),
            (self.unmatched_server, "mustpaste-unmatched-http"),
        ):
            t = threading.Thread(target=srv.serve_forever, name=name, daemon=True)
            t.start()
            self._threads.append(t)
        return self

    def stop(self) -> None:
        for srv in (self.main_server, self.cross_server, self.unmatched_server):
            if srv is not None:
                srv.shutdown()
                srv.server_close()
        self.main_server = None
        self.cross_server = None
        self.unmatched_server = None
        self._threads.clear()

    def __enter__(self) -> DualOriginTestServer:
        return self.start()

    def __exit__(self, *_: object) -> None:
        self.stop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the MustPaste interactive test suite server.")
    parser.add_argument("--main-port", type=int, default=8765, help="Main origin port (default: 8765)")
    parser.add_argument("--cross-port", type=int, default=8766, help="Cross-origin iframe port (default: 8766)")
    parser.add_argument("--unmatched-port", type=int, default=8767, help="Unmatched host port (default: 8767)")
    args = parser.parse_args()

    with DualOriginTestServer(args.main_port, args.cross_port, args.unmatched_port, verbose=True) as srv:
        print("MustPaste Test Suite running:")
        print(f"  Main origin:    {srv.index_url}")
        print(f"  Cross origin:   {srv.cross_url}")
        print(f"  Unmatched host: {srv.unmatched_index_url}")
        print("Press Ctrl+C to stop.")
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            print("\nStopping servers...")


if __name__ == "__main__":
    main()
