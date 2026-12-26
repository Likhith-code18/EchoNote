"""Optional loopback smoke test. Requires a built frontend, Node, Playwright and Chrome."""
import asyncio
import os
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

import uvicorn

from config import Config
from server import create_app


class FakeProvider:
    def __init__(self):
        self.calls = 0

    def transcribe(self, data):
        assert data.startswith(b"RIFF")
        self.calls += 1
        time.sleep(.25)
        return f"synthetic segment {self.calls}"


async def exercise(errors):
    # An asyncio callback failure otherwise prints a traceback but returns zero.
    # Keep this handler installed through the event loop's final cleanup.
    phase = "startup"

    def report(loop, context):
        errors.append(phase)
        loop.default_exception_handler(context)

    asyncio.get_running_loop().set_exception_handler(report)
    cfg = Config()
    cfg.OPENAI_API_KEY = cfg.SARVAM_API_KEY = cfg.AUDIO_CHUNK_SAVE_DIR = ""
    cfg.STT_PROVIDER = "local_whisper"
    cfg.AUDIO_SAMPLE_RATE_HZ = 16000
    cfg.AUDIO_CHUNK_DURATION_SECONDS = 1
    cfg.AUDIO_CHUNK_OVERLAP_SECONDS = .5
    fake = FakeProvider()
    with tempfile.TemporaryDirectory() as directory, socket.socket() as sock, patch(
        "server.MicrophoneAudioSource", side_effect=AssertionError("hardware forbidden")
    ):
        sock.bind(("127.0.0.1", 0))
        cfg.API_PORT = sock.getsockname()[1]
        # Force mkdir failure without touching any real history directory.
        blocked = Path(directory) / "unavailable"
        blocked.write_text("synthetic", encoding="utf-8")
        app = create_app(cfg, lambda *_: fake, str(blocked))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", proxy_headers=False))
        worker = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            for _ in range(100):
                if server.started or worker.done():
                    break
                await asyncio.sleep(.05)
            assert server.started, "Smoke server did not start"
            phase = "browser run"
            await asyncio.to_thread(
                subprocess.run, ["node", str(Path(__file__).with_suffix(".cjs")), str(cfg.API_PORT)],
                check=True, timeout=80, env=os.environ.copy(),
            )
            assert fake.calls == 4, fake.calls
            phase = "connection drain"
            for _ in range(100):
                if not server.server_state.connections and not app.state.server_state.ws_clients:
                    break
                await asyncio.sleep(.05)
            assert not app.state.server_state.ws_clients, "WebSocket clients still connected"
            assert not server.server_state.connections, "HTTP or WebSocket transports still open"
        finally:
            phase = "server shutdown"
            server.should_exit = True
            await asyncio.wait_for(worker, timeout=10)


def main():
    errors = []
    if os.name == "nt":
        # Proactor socket shutdown can raise WinError 10054 before transport
        # cleanup finishes, leaving Uvicorn waiting for server.wait_closed().
        # Only the loopback test uses the selector loop. Node runs in a thread.
        with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
            runner.run(exercise(errors))
    else:
        asyncio.run(exercise(errors))
    if errors:
        raise RuntimeError(f"Unhandled asyncio errors during {', '.join(errors)}")
    print("Synthetic browser assertions, connection drain and server shutdown passed")


if __name__ == "__main__":
    main()
