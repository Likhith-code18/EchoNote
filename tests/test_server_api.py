"""Integration tests for the FastAPI backend server (server.py)."""

import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock

import pytest
from starlette.websockets import WebSocketDisconnect
from fastapi.testclient import TestClient

from config import Config
from server import create_app
from src.audio.wav_encoding import pcm_to_wav_bytes
from src.stt.providers.base import SpeechProvider


class _FakeProvider(SpeechProvider):
    def __init__(self, responses):
        self._responses = list(responses)
        self._idx = 0

    def transcribe(self, audio: bytes) -> str:
        if not self._responses:
            return ""
        text = self._responses[self._idx % len(self._responses)]
        self._idx += 1
        return text


def _make_test_client(tmp_path, responses=None, *, provider="local_whisper"):
    cfg = Config()
    cfg.STT_PROVIDER = provider
    cfg.STT_LANGUAGE = "en"
    cfg.STT_DEDUPLICATE_OVERLAPS = True
    cfg.AUDIO_CHUNK_DURATION_SECONDS = 1.0
    cfg.AUDIO_CHUNK_OVERLAP_SECONDS = 0.5
    cfg.AUDIO_CHUNK_SAVE_DIR = ""

    fake_provider = _FakeProvider(responses or ["hello team", "team let us begin"])
    app = create_app(
        app_config=cfg,
        provider_factory=lambda _name, _cfg: fake_provider,
        sessions_dir=str(tmp_path / "sessions"),
    )
    return TestClient(
        app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 51000),
        headers={"X-EchoNote": "1", "Origin": "http://127.0.0.1:8000"},
    )


def _sample_wav_bytes(duration_seconds: float = 1.5, sample_rate: int = 8000) -> bytes:
    pcm = b"\x02\x00" * int(duration_seconds * sample_rate)
    return pcm_to_wav_bytes(
        pcm, channels=1, sample_width_bytes=2, sample_rate_hz=sample_rate
    )


def test_health_and_config_update(tmp_path):
    client = _make_test_client(tmp_path)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    bad_patch = client.patch(
        "/api/config",
        json={
            "audio_chunk_duration_seconds": 2.0,
            "audio_chunk_overlap_seconds": 2.5,
        },
    )
    assert bad_patch.status_code == 422

    ok_patch = client.patch(
        "/api/config",
        json={"stt_language": "fr"},
    )
    assert ok_patch.status_code == 200
    assert "stt_provider" not in ok_patch.json()
    assert ok_patch.json()["stt_language"] == "fr"


def test_startup_provider_matches_runtime_and_session_metadata(tmp_path):
    with _make_test_client(tmp_path, provider="  LOCAL_WHISPER ") as client:
        status = client.get("/api/status").json()
        state = client.app.state.server_state
        assert state.config.STT_PROVIDER == "local_whisper"
        assert set(status["health"]) == {"status", "recording", "active_source", "language"}
        assert set(status["config"]) == {
            "stt_language", "stt_deduplicate_overlaps", "local_whisper_model_size",
            "audio_sample_rate_hz", "audio_chunk_duration_seconds", "audio_chunk_overlap_seconds",
        }
        sid = _start(client)
        assert state.sessions.get_active_session()["provider"] == "local_whisper"
        live = client.get("/api/status").json()
        assert "local_whisper" not in str(live["activities"])
        stopped = _stop(client, sid, 0).json()
        path = f"/api/sessions/{sid}"
        for item in (live["active_session"], stopped, client.get(path).json(),
                     client.get("/api/sessions").json()["sessions"][0],
                     client.get(path + "/export?format=json").json()):
            assert "provider" not in item and "model" not in item
        assert "**Provider:**" not in client.get(path + "/export?format=md").text
        assert state.sessions.get_session(sid)["provider"] == "local_whisper"


@pytest.mark.parametrize("provider,field", [
    ("local_whisper", "local_whisper_model_size"),
    ("openai", "openai_stt_model"),
    ("sarvam", "sarvam_stt_model"),
])
def test_private_routing_fields_reject_whole_patch(tmp_path, provider, field):
    with _make_test_client(tmp_path) as client:
        original = client.get("/api/config").json()
        response = client.patch("/api/config", json={
            "stt_provider": provider, field: "  ", "stt_language": "hi",
            "audio_chunk_duration_seconds": 2, "stt_deduplicate_overlaps": False,
        })
        assert response.status_code == 422
        assert client.get("/api/config").json() == original


def test_blank_whisper_size_rejects_whole_patch(tmp_path):
    with _make_test_client(tmp_path) as client:
        original = client.get("/api/config").json()
        response = client.patch("/api/config", json={"local_whisper_model_size": " ", "stt_language": "hi"})
        assert response.status_code == 422
        assert client.get("/api/config").json() == original


def test_cache_tracks_only_effective_provider_settings(tmp_path):
    with _make_test_client(tmp_path) as client:
        state = client.app.state.server_state
        state.provider_factory = Mock(side_effect=lambda name, cfg: _FakeProvider(["test"]))
        initial = state.get_provider()
        model = state.config.LOCAL_WHISPER_MODEL_SIZE
        response = client.patch("/api/config", json={
            "stt_language": " en ",
            "local_whisper_model_size": model,
            "audio_chunk_duration_seconds": 2, "stt_deduplicate_overlaps": False,
        })
        assert response.status_code == 200
        assert state.get_provider() is initial
        for change in ({"stt_language": "hi"}, {"local_whisper_model_size": "other"}):
            previous = state.get_provider()
            assert client.patch("/api/config", json=change).status_code == 200
            assert state.get_provider() is not previous
        assert state.provider_factory.call_count == 3


def test_file_upload_transcription_stitching_and_exports(tmp_path):
    client = _make_test_client(
        tmp_path, responses=["Welcome everyone.", "Everyone, let's begin.", "let's begin now"]
    )
    wav_bytes = _sample_wav_bytes(duration_seconds=1.6, sample_rate=8000)

    res = client.post(
        "/api/transcribe/file",
        files={"file": ("demo.wav", wav_bytes, "audio/wav")},
        data={"title": "Quarterly Sync"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["title"] == "Quarterly Sync"
    assert body["transcript"] == "Welcome everyone. let's begin. now"
    assert body["word_count"] == 5

    session_id = body["id"]
    listed = client.get("/api/sessions")
    assert listed.status_code == 200
    assert len(listed.json()["sessions"]) == 1

    for fmt in ("txt", "md", "json", "srt", "vtt"):
        exp = client.get(f"/api/sessions/{session_id}/export?format={fmt}")
        assert exp.status_code == 200
        assert "attachment" in exp.headers["content-disposition"]

    deleted = client.delete(f"/api/sessions/{session_id}")
    assert deleted.status_code == 200
    assert client.get(f"/api/sessions/{session_id}").status_code == 404


def test_browser_session_chunk_streaming_and_websocket(tmp_path):
    client = _make_test_client(
        tmp_path, responses=["first phrase here", "phrase here second part"]
    )

    with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts", headers={"origin": "http://127.0.0.1:8000"}) as ws:
        snapshot = ws.receive_json()
        assert snapshot["type"] == "snapshot"

    start = client.post(
        "/api/session/start",
        json={"title": "Browser Mic Meeting", "source": "browser"},
    )
    assert start.status_code == 200
    assert start.json()["status"] == "recording"

    chunk1 = client.post(
        "/api/transcribe/chunk",
        files={"file": ("c0.wav", _sample_wav_bytes(1.0), "audio/wav")},
        data={"session_id": start.json()["id"], "chunk_index": "0"},
    )
    assert chunk1.status_code == 200
    assert chunk1.json()["text"] == "first phrase here"

    chunk2 = client.post(
        "/api/transcribe/chunk",
        files={"file": ("c1.wav", _sample_wav_bytes(1.0), "audio/wav")},
        data={"session_id": start.json()["id"], "chunk_index": "1"},
    )
    assert chunk2.status_code == 200
    assert chunk2.json()["text"] == "second part"

    stopped = client.post("/api/session/stop", params={"session_id": start.json()["id"], "chunk_count": 2})
    assert stopped.status_code == 200
    assert stopped.json()["status"] == "completed"
    assert stopped.json()["transcript"] == "first phrase here second part"


def _start(client, source="browser"):
    response = client.post("/api/session/start", json={"source": source})
    assert response.status_code == 200
    return response.json()["id"]


def _chunk(client, sid, index, wav=None):
    return client.post("/api/transcribe/chunk",
                       data={"session_id": sid, "chunk_index": index},
                       files={"file": ("chunk.wav", wav or _sample_wav_bytes(.05))})


def _stop(client, sid, count):
    return client.post("/api/session/stop", params={"session_id": sid, "chunk_count": count})


def test_boundary(tmp_path, monkeypatch):
    microphone = Mock(side_effect=AssertionError("unexpected microphone"))
    monkeypatch.setattr("server.MicrophoneAudioSource", microphone)
    with _make_test_client(tmp_path) as client:
        for headers in [{"origin": "https://example.org"}, {"origin": "null"},
                        {"sec-fetch-site": "cross-site"}, {"host": "example.org"},
                        {"origin": "http://127.0.0.1:5173"}]:
            assert client.get("/api/sessions", headers=headers).status_code == 403
            assert client.post("/api/session/start", json={}, headers=headers).status_code == 403
            assert client.options("/api/config", headers=headers).status_code == 403
        del client.headers["origin"]
        del client.headers["x-echonote"]
        assert client.post("/api/session/start", json={}).status_code == 403
        assert client.get("/api/status").headers["cache-control"] == "no-store"
        for headers in [{}, {"origin": "null"}, {"origin": "https://example.org"}]:
            with pytest.raises(WebSocketDisconnect):
                with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts", headers=headers):
                    pytest.fail("untrusted websocket accepted")
    microphone.assert_not_called()


def test_upload_limits(tmp_path):
    from src.web_guard import CHUNK_LIMIT, FILE_LIMIT
    with _make_test_client(tmp_path) as client:
        assert client.post("/api/transcribe/file", content=iter([bytes(1024**2)] * 26)).status_code == 413
        assert client.post("/api/transcribe/file", headers={"content-length": str(FILE_LIMIT + 65537)}).status_code == 413
        for data in [b"x", b"RIFF", _sample_wav_bytes()[:-2], _sample_wav_bytes(.5, 1)]:
            assert client.post("/api/transcribe/file", files={"file": ("x.wav", data)}).status_code == 400
        sid = _start(client)
        assert _chunk(client, sid, 0, bytes(CHUNK_LIMIT + 1)).status_code == 413
        assert _chunk(client, sid, 0, b"x").status_code == 400
        assert _chunk(client, sid, 0).status_code == 200


def test_delayed_final_and_rollover(tmp_path):
    entered, release = threading.Event(), threading.Event()
    calls = []

    def delayed(audio):
        calls.append(audio)
        if len(calls) == 2:
            entered.set()
            assert release.wait(5)
        return ["first word", "word final", "final again"][len(calls) - 1]

    with _make_test_client(tmp_path) as client, ThreadPoolExecutor(2) as pool:
        sid = _start(client)
        client.app.state.server_state.get_provider().transcribe = delayed
        assert _chunk(client, sid, 1).status_code == 409
        assert _chunk(client, sid, 0).status_code == 200
        assert _chunk(client, sid, 0).status_code == 409
        assert _stop(client, sid, 2).status_code == 409
        pending = pool.submit(_chunk, client, sid, 1)
        assert entered.wait(5)
        stopped = pool.submit(_stop, client, sid, 2)
        assert client.get("/api/health").json()["recording"]
        assert not stopped.done()
        release.set()
        assert pending.result(5).status_code == 200
        assert stopped.result(5).json()["transcript"] == "first word final"
        assert _chunk(client, sid, 2).status_code == 409
        new = _start(client)
        assert _chunk(client, sid, 0).status_code == 409
        assert _stop(client, sid, 0).status_code == 409
        assert _chunk(client, new, 0).json()["text"] == "final again"
        assert _stop(client, new, 1).json()["transcript"] == "final again"
        assert len(calls) == 3


def test_failed_chunk_and_silence(tmp_path):
    with _make_test_client(tmp_path) as client:
        sid = _start(client)
        provider = client.app.state.server_state.get_provider()
        provider.transcribe = Mock(side_effect=["", "hello", RuntimeError("private")])
        assert _chunk(client, sid, 0).json()["skipped"]
        assert _chunk(client, sid, 1).json()["segment"]["start_seconds"] == .5
        failed = _chunk(client, sid, 2)
        assert failed.status_code == 502 and "private" not in failed.text
        assert _stop(client, sid, 3).status_code == 409
        result = client.post("/api/session/stop", params={"session_id": sid, "incomplete": True})
        assert result.json()["status"] == "error"
        assert result.json()["transcript"] == "hello"


def test_delayed_microphone_drain(tmp_path, monkeypatch):
    stop, release = threading.Event(), threading.Event()

    class SyntheticMic:
        def __init__(self, **kwargs):
            pass

        def stream(self):
            assert stop.wait(5)
            assert release.wait(5)
            yield _sample_wav_bytes(.1)

        def stop(self):
            stop.set()

    monkeypatch.setattr("server.MicrophoneAudioSource", SyntheticMic)
    with _make_test_client(tmp_path) as client, ThreadPoolExecutor(1) as pool:
        sid = _start(client, "microphone")
        assert _chunk(client, sid, 0).status_code == 409
        result = pool.submit(_stop, client, sid, 0)
        assert stop.wait(5)
        assert client.get("/api/health").json()["recording"]
        release.set()
        assert result.result(5).json()["transcript"] == "hello team"
        assert not client.get("/api/health").json()["recording"]


def test_browser_silence_and_zero_overlap_keep_repeated_words(tmp_path):
    with _make_test_client(tmp_path, ["yes", "", "yes", "yes", "yes"]) as client:
        sid = _start(client)
        for i in range(3):
            assert _chunk(client, sid, i).status_code == 200
        assert _stop(client, sid, 3).json()["transcript"] == "yes yes"
        assert client.patch("/api/config", json={"audio_chunk_overlap_seconds": 0}).status_code == 200
        sid = _start(client)
        for i in range(2):
            assert _chunk(client, sid, i).status_code == 200
        result = _stop(client, sid, 2).json()
        assert result["transcript"] == "yes yes"
        assert result["stitching_enabled"] is False


def test_shutdown_marks_interrupted_browser_session(tmp_path):
    with _make_test_client(tmp_path) as client:
        sid = _start(client)
        assert _chunk(client, sid, 0).status_code == 200
    with _make_test_client(tmp_path) as client:
        recovered = client.get("/api/sessions/" + sid).json()
        assert recovered["status"] == "error"
        assert recovered["transcript"] == "hello team"


def test_microphone_overload_visible_in_history_and_socket(tmp_path, monkeypatch):
    from src.core.exceptions import CaptureInterruptedError

    class OverloadedMic:
        def __init__(self, **kwargs):
            pass

        def stream(self):
            yield _sample_wav_bytes(.1)
            raise CaptureInterruptedError("Microphone queue full. Transcript incomplete.")

    monkeypatch.setattr("server.MicrophoneAudioSource", OverloadedMic)
    with _make_test_client(tmp_path) as client:
        with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts",
                                      headers={"origin": "http://127.0.0.1:8000"}) as ws:
            assert ws.receive_json()["type"] == "snapshot"
            sid = _start(client, "microphone")
            events = [ws.receive_json() for _ in range(3)]
            failure = next(e for e in events if e["type"] == "session_error")
            assert "queue full" in failure["error"]
            record = client.get("/api/sessions/" + sid).json()
            assert record["status"] == "error"
            assert record["error"] == failure["error"]
            assert record["transcript"] == "hello team"


def test_local_origin_contract(tmp_path):
    with _make_test_client(tmp_path) as client:
        for port in [5173, 8000]:
            host = f"localhost:{port}"
            headers = {"host": host, "origin": "http://" + host, "sec-fetch-site": "same-origin"}
            assert client.get("/api/status", headers=headers).status_code == 200
            # TestClient derives the ASGI socket address from the URL. Use
            # numeric loopback while preserving the browser's localhost Host.
            with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts", headers=headers) as ws:
                assert ws.receive_json()["type"] == "snapshot"
        for headers in [{"origin": "http://localhost:8000"}, {"sec-fetch-site": "same-site"},
                        {"sec-fetch-site": "cross-site"}, {"host": "example.org:8000"}]:
            with pytest.raises(WebSocketDisconnect):
                with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts", headers=headers):
                    pytest.fail("untrusted websocket accepted")
        assert client.patch("/api/config", headers={"x-echonote": ""}, json={}).status_code == 403
        assert client.get("/api/config").headers.get("access-control-allow-origin") is None


def test_browser_caption_positions_and_short_tail(tmp_path):
    with _make_test_client(tmp_path, ["first", "first", "", "last"]) as client:
        sid = _start(client)
        for i, length in enumerate([1, 1, 1, .625]):
            assert _chunk(client, sid, i, _sample_wav_bytes(length)).status_code == 200
        session = _stop(client, sid, 4).json()
        assert session["caption_timing"] == "estimated_chunk_windows"
        assert [(s["chunk_index"], s["start_seconds"], s["end_seconds"])
                for s in session["segments"]] == [(0, 0, 1), (3, 1.5, 2.125)]
        url = f"/api/sessions/{sid}/export?format="
        assert "00:00:01,500 --> 00:00:02,125" in client.get(url + "srt").text
        assert "00:00:01.500 --> 00:00:02.125" in client.get(url + "vtt").text
        assert "[00:00:01.500]" in client.get(url + "md").text


def test_fractional_file_windows_match_pcm_and_skip_silence(tmp_path):
    with _make_test_client(tmp_path, ["", "phrase", "tail"]) as client:
        rate = 8000
        settings = {"audio_chunk_duration_seconds": 4000.9 / rate,
                    "audio_chunk_overlap_seconds": 1000.1 / rate}
        assert client.patch("/api/config", json=settings).status_code == 200
        data = pcm_to_wav_bytes(bytes(7201 * 4), 2, 2, rate)
        result = client.post("/api/transcribe/file", files={"file": ("stereo.wav", data)})
        assert result.status_code == 200
        session = result.json()
        assert session["duration_seconds"] == 7201 / rate
        assert [(s["start_seconds"], s["end_seconds"]) for s in session["segments"]] == [
            (3000 / rate, 7000 / rate), (6000 / rate, 7201 / rate)
        ]


def test_write_failure_is_visible_and_exportable(tmp_path, monkeypatch):
    from pathlib import Path
    with _make_test_client(tmp_path) as client:
        sid = _start(client)
        assert _chunk(client, sid, 0).status_code == 200
        with monkeypatch.context() as context:
            context.setattr(Path, "open", Mock(side_effect=OSError("simulated disk full")))
            session = _stop(client, sid, 1).json()
        assert session["volatile"] and "Could not save history" in session["storage_warning"]
        assert client.get("/api/sessions").json()["sessions"][0] == session
        assert client.get(f"/api/sessions/{sid}/export?format=txt").text.strip() == "hello team"
        events = client.get("/api/status").json()["activities"]
        assert any(e["kind"] == "error" and "Export before" in e["title"] for e in events)


@pytest.mark.parametrize("host", [
    "", "0.0.0.0", "::", "192.168.1.2", "203.0.113.2", "2001:db8::1",
    "localhost.example", "127.0.0.1.example", "127.1", "0", "::ffff:192.0.2.1",
])
def test_web_factory_and_launcher_refuse_unsafe_hosts(monkeypatch, host):
    import server
    import uvicorn

    run = Mock()
    monkeypatch.setattr(uvicorn, "run", run)
    monkeypatch.setattr(server.default_config, "API_HOST", host)
    with pytest.raises(ValueError, match="loopback"):
        create_app(sessions_dir="")
    with pytest.raises(ValueError, match="loopback"):
        server.main()
    run.assert_not_called()


@pytest.mark.parametrize("host,expected", [
    ("localhost", "127.0.0.1"), ("127.0.0.1", "127.0.0.1"), ("::1", "::1"),
])
def test_both_launchers_pin_numeric_host_and_disable_proxy_headers(monkeypatch, host, expected):
    import runpy
    import server
    import uvicorn

    run = Mock()
    monkeypatch.setattr(uvicorn, "run", run)
    monkeypatch.setattr(server.default_config, "API_HOST", host)
    server.main()
    runpy.run_module("app", run_name="__main__")
    assert run.call_count == 2
    for call in run.call_args_list:
        assert call.kwargs["host"] == expected
        assert call.kwargs["proxy_headers"] is False
        assert call.kwargs["access_log"] is False


def test_direct_runner_overrides_are_rejected_before_startup(monkeypatch):
    import server

    monkeypatch.delenv("UVICORN_HOST", raising=False)
    server._check_runner_options(["server:app", "--host", "127.0.0.1"])
    for args in [["server:app", "--host", "0.0.0.0"],
                 ["server:create_app", "--factory", "--host=::"],
                 ["server:app", "--fd", "4"], ["server:app", "--host"]]:
        with pytest.raises(ValueError):
            server._check_runner_options(args)
    monkeypatch.setenv("UVICORN_HOST", "0.0.0.0")
    with pytest.raises(ValueError):
        server._check_runner_options(["server:app"])


@pytest.mark.parametrize("peer,local_address", [
    ("192.0.2.10", "127.0.0.1"), ("2001:db8::1", "127.0.0.1"),
    ("127.0.0.1", "192.0.2.11"), ("127.0.0.1", "0.0.0.0"),
    ("localhost", "127.0.0.1"), (None, "127.0.0.1"), ("127.0.0.1", None),
])
def test_nonlocal_or_missing_socket_addresses_fail_closed(tmp_path, peer, local_address):
    app = _make_test_client(tmp_path).app
    factory = Mock(side_effect=AssertionError("provider should never be called"))
    app.state.server_state.provider_factory = factory

    async def addresses(scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            scope["client"] = (peer, 53121) if peer else None
            scope["server"] = (local_address, 8000) if local_address else None
        await app(scope, receive, send)

    headers = {"host": "127.0.0.1:8000", "origin": "http://127.0.0.1:8000",
               "x-forwarded-for": "127.0.0.1", "x-echonote": "1", "sec-fetch-site": "same-origin"}
    with TestClient(addresses, base_url="http://127.0.0.1:8000", headers=headers) as client:
        assert client.get("/api/status").status_code == 403
        assert client.get("/").status_code == 403
        assert client.post("/api/session/start", json={"source": "microphone"}).status_code == 403
        with pytest.raises(WebSocketDisconnect) as exc:
            with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts", headers=headers):
                pytest.fail("unexpected WebSocket")
        assert exc.value.code == 1008
    factory.assert_not_called()


def test_ipv6_loopback_socket_and_origin(tmp_path):
    app = _make_test_client(tmp_path).app
    headers = {"origin": "http://[::1]:8000", "host": "[::1]:8000"}
    with TestClient(app, client=("::1", 54000), base_url="http://[::1]:8000", headers=headers) as client:
        assert client.get("/api/health").status_code == 200
        with client.websocket_connect("ws://[::1]:8000/ws/transcripts", headers=headers) as ws:
            assert ws.receive_json()["type"] == "snapshot"


def test_private_errors_stay_out_of_api_socket_history_and_logs(tmp_path, caplog):
    marker = "synthetic-private-provider-detail"
    with _make_test_client(tmp_path) as client:
        state = client.app.state.server_state
        state.config.OPENAI_API_KEY = state.config.SARVAM_API_KEY = marker
        assert marker not in client.get("/api/config").text
        invalid = client.post("/api/session/start", json={"source": marker})
        assert invalid.status_code == 422 and marker not in invalid.text
        factory = state.provider_factory
        state.provider_factory = Mock(side_effect=ValueError(marker))
        failed = client.post("/api/session/start", json={"source": "browser"})
        assert failed.status_code == 400 and marker not in failed.text
        state.provider_factory = factory
        state.get_provider().transcribe = Mock(side_effect=RuntimeError(marker))
        failed = client.post("/api/transcribe/file", files={"file": ("x.wav", _sample_wav_bytes())})
        assert failed.status_code == 502 and marker not in failed.text
        sid = _start(client)
        failed = _chunk(client, sid, 0)
        assert failed.status_code == 502 and marker not in failed.text
        with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts",
                                      headers={"origin": "http://127.0.0.1:8000"}) as ws:
            assert marker not in ws.receive_text()
            result = client.post("/api/session/stop", params={"session_id": sid, "incomplete": True})
            assert result.status_code == 200 and marker not in result.text
            event = ws.receive_json()
            assert event["type"] == "session_error" and marker not in str(event)
        assert marker not in (tmp_path / "sessions" / (sid + ".json")).read_text(encoding="utf8")
        assert marker not in caplog.text


@pytest.mark.parametrize("route", ["start", "file"])
def test_provider_load_keeps_loop_responsive(tmp_path, route):
    with _make_test_client(tmp_path) as client:
        state = client.app.state.server_state
        threads = []

        def factory(*args):
            threads.append(threading.get_ident())
            return _FakeProvider(["ok"])

        state.provider_factory = factory
        if route == "start":
            _start(client)
        else:
            assert client.post("/api/transcribe/file",
                               files={"file": ("x.wav", _sample_wav_bytes())}).status_code == 200
        assert len(threads) == 1 and threads[0] != client.portal.call(threading.get_ident)


def test_immediate_mic_failure_orders_events(tmp_path, monkeypatch):
    import asyncio
    from src.core.exceptions import AudioCaptureError

    mic = Mock()
    mic.stream.side_effect = AudioCaptureError("synthetic failure")
    monkeypatch.setattr("server.MicrophoneAudioSource", Mock(return_value=mic))
    with _make_test_client(tmp_path) as client:
        state = client.app.state.server_state
        send = state.broadcast

        async def slow_start(event):
            if event["type"] == "session_started":
                await asyncio.sleep(.05)
            await send(event)

        state.broadcast = slow_start
        with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts",
                                      headers={"origin": "http://127.0.0.1:8000"}) as ws:
            assert ws.receive_json()["type"] == "snapshot"
            sid = _start(client, "microphone")
            assert ws.receive_json()["type"] == "session_started"
            terminal = ws.receive_json()
            assert terminal["type"] == "session_error"
            assert terminal["session"]["id"] == sid


@pytest.mark.parametrize("shutdown", [False, True])
def test_slow_mic_timeout_preserves_ownership(tmp_path, monkeypatch, shutdown):
    entered, release = threading.Event(), threading.Event()
    mic = Mock()
    mic.stream.return_value = iter([_sample_wav_bytes(.1)])
    monkeypatch.setattr("server.MicrophoneAudioSource", Mock(return_value=mic))
    monkeypatch.setattr("server.MIC_DRAIN_SECONDS", .05)

    def delayed(audio):
        entered.set()
        assert release.wait(5)
        return "late tail"

    client = _make_test_client(tmp_path)
    state = client.app.state.server_state
    state.get_provider().transcribe = delayed
    try:
        with client:
            sid = _start(client, "microphone")
            assert entered.wait(3)
            worker = state._pipeline_thread
            if not shutdown:
                assert _stop(client, sid, 0).status_code == 503
                assert client.post("/api/session/start", json={"source": "browser"}).status_code == 409
                release.set()
                worker.join(3)
                assert client.get("/api/sessions/" + sid).json()["transcript"] == "late tail"
                new = _start(client)
                assert _stop(client, new, 0).json()["transcript"] == ""
        mic.stop.assert_called_once()
        if shutdown:
            assert worker.is_alive()
            assert state.sessions.get_active_session() is None
    finally:
        release.set()
    worker.join(3)
    assert not worker.is_alive()
    if shutdown:
        record = state.sessions.get_session(sid)
        assert record["status"] == "error" and not record["transcript"]


def test_cancelled_inference_keeps_gate_until_thread_exits(tmp_path):
    import asyncio
    import httpx

    app = _make_test_client(tmp_path).app
    entered, release = threading.Event(), threading.Event()

    def delayed(audio):
        entered.set()
        assert release.wait(5)
        return "discard me"

    app.state.server_state.get_provider().transcribe = delayed

    async def scenario():
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 50001))
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8000",
                                     headers={"X-EchoNote": "1"}) as client:
            start = await client.post("/api/session/start", json={"source": "browser"})
            sid = start.json()["id"]
            chunk = asyncio.create_task(client.post("/api/transcribe/chunk",
                data={"session_id": sid, "chunk_index": 0},
                files={"file": ("chunk.wav", _sample_wav_bytes(.1))}))
            try:
                assert await asyncio.to_thread(entered.wait, 3)
                chunk.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await chunk
                stop = asyncio.create_task(client.post("/api/session/stop",
                    params={"session_id": sid, "incomplete": True}))
                await asyncio.sleep(.05)
                assert not stop.done()
                assert (await client.get("/api/health")).json()["recording"]
            finally:
                release.set()
            assert (await asyncio.wait_for(stop, 3)).json()["transcript"] == ""
            new = await client.post("/api/session/start", json={"source": "browser"})
            assert new.json()["id"] != sid and not new.json()["transcript"]

    asyncio.run(scenario())


@pytest.mark.parametrize("enabled,expected", [(True, "Go now"), (False, "Go go now")])
def test_stitching_setting_with_positive_overlap(tmp_path, monkeypatch, enabled, expected):
    mic = Mock()
    mic.stream.return_value = iter([_sample_wav_bytes(.1)] * 2)
    monkeypatch.setattr("server.MicrophoneAudioSource", Mock(return_value=mic))
    with _make_test_client(tmp_path, ["Go", "go now"]) as client:
        settings = client.patch("/api/config", json={"stt_deduplicate_overlaps": enabled}).json()
        assert settings["stt_deduplicate_overlaps"] is enabled
        assert settings["audio_chunk_overlap_seconds"] == .5
        sid = _start(client)
        for index in range(2):
            assert _chunk(client, sid, index).status_code == 200
        browser = _stop(client, sid, 2).json()
        assert browser["transcript"] == expected
        assert browser["stitching_enabled"] is enabled
        upload = client.post("/api/transcribe/file",
                             files={"file": ("test.wav", _sample_wav_bytes(1.5))})
        assert upload.json()["transcript"] == expected
        assert upload.json()["stitching_enabled"] is enabled
        with client.websocket_connect("ws://127.0.0.1:8000/ws/transcripts",
                                      headers={"origin": "http://127.0.0.1:8000"}) as ws:
            assert ws.receive_json()["type"] == "snapshot"
            sid = _start(client, "microphone")
            events = [ws.receive_json() for _ in range(4)]
            assert any(e["type"] == "session_stopped" for e in events)
            assert client.get("/api/sessions/" + sid).json()["transcript"] == expected
        assert client.patch("/api/config", json={"stt_deduplicate_overlaps": not enabled}).is_success
        for session_id in [browser["id"], upload.json()["id"], sid]:
            assert client.get("/api/sessions/" + session_id).json()["stitching_enabled"] is enabled
