"""Check smoke harness failures without starting a browser or listener."""
import asyncio
import subprocess
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from tests import browser_smoke


@pytest.fixture
def harness(monkeypatch):
    server = SimpleNamespace(started=False, should_exit=False, reset=False,
                             server_state=SimpleNamespace(connections=set()))

    async def serve(sockets):
        server.started = True
        while not server.should_exit:
            await asyncio.sleep(.01)
        if server.reset:
            def fail_close():
                raise ConnectionResetError(10054, "synthetic socket reset")

            asyncio.get_running_loop().call_soon(fail_close)

    server.serve = serve
    monkeypatch.setattr(browser_smoke.uvicorn, "Server", lambda config: server)
    monkeypatch.setattr(browser_smoke, "FakeProvider", lambda: SimpleNamespace(calls=4))
    server.run_browser = Mock()
    monkeypatch.setattr(browser_smoke.subprocess, "run", server.run_browser)
    return server


def test_async_shutdown_failure_is_visible_and_fatal(harness, capsys, caplog):
    harness.reset = True
    with pytest.raises(RuntimeError, match="server shutdown"):
        browser_smoke.main()
    assert "synthetic socket reset" in caplog.text
    assert "passed" not in capsys.readouterr().out


def test_failed_browser_command_survives_cleanup(harness, capsys):
    failure = subprocess.CalledProcessError(1, "synthetic browser")
    harness.run_browser.side_effect = failure
    with pytest.raises(subprocess.CalledProcessError) as caught:
        browser_smoke.main()
    assert caught.value is failure
    assert harness.run_browser.call_args.kwargs["check"] is True
    assert harness.should_exit
    assert "passed" not in capsys.readouterr().out
