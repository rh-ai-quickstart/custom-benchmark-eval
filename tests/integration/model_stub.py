"""A tiny deterministic OpenAI-compatible model stub for integration tests.

Runs a threaded HTTP server on an ephemeral 127.0.0.1 port (no network access,
no GPU, no external model). Responses are scripted per prompt. The stub lets a
test omit or corrupt token ``usage`` so the nullable-metrics contract can be
exercised end-to-end through the real :class:`ModelClient`.
"""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


def _make_handler(config: dict[str, Any]) -> type[BaseHTTPRequestHandler]:
    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args: object) -> None:
            return

        def _send(self, code: int, obj: Any) -> None:
            data = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self) -> None:  # noqa: N802 - http.server API
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length) or b"{}")
            messages = payload.get("messages") or [{}]
            prompt = messages[-1].get("content", "")
            config["calls"].append(prompt)

            if prompt in config["http500"]:
                self._send(500, {"error": {"message": "stub internal error SECRET"}})
                return
            if prompt in config["null_content"]:
                self._send(
                    200,
                    {
                        "choices": [{"index": 0, "message": {"role": "assistant", "content": None}}],
                        "usage": {"total_tokens": 5},
                    },
                )
                return

            text, tokens = config["mapping"].get(prompt, ("I do not know.", 6))
            body: dict[str, Any] = {
                "id": "chatcmpl-stub",
                "object": "chat.completion",
                "model": payload.get("model", "stub-model"),
                "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
            }
            if prompt in config["omit_usage"]:
                pass  # no usage object at all
            elif prompt in config["malformed_usage"]:
                body["usage"] = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": "not-a-number"}
            else:
                body["usage"] = {
                    "prompt_tokens": max(tokens - 1, 0),
                    "completion_tokens": 1,
                    "total_tokens": tokens,
                }
            self._send(200, body)

    return _Handler


class ModelStub:
    """Context-managed deterministic model endpoint."""

    def __init__(
        self,
        mapping: dict[str, tuple[str, int]],
        *,
        omit_usage: tuple[str, ...] = (),
        malformed_usage: tuple[str, ...] = (),
        http500: tuple[str, ...] = (),
        null_content: tuple[str, ...] = (),
    ) -> None:
        self._config: dict[str, Any] = {
            "mapping": dict(mapping),
            "omit_usage": set(omit_usage),
            "malformed_usage": set(malformed_usage),
            "http500": set(http500),
            "null_content": set(null_content),
            "calls": [],
        }
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.endpoint: str = ""

    def __enter__(self) -> ModelStub:
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(self._config))
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        host, port = self._server.server_address[:2]
        self.endpoint = f"http://{host}:{port}/v1"
        return self

    def __exit__(self, *_exc: object) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
        if self._thread is not None:
            self._thread.join(timeout=5)

    @property
    def calls(self) -> list[str]:
        return list(self._config["calls"])
