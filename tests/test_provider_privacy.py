"""Synthetic markers for provider output, diagnostics and CLI boundaries."""

import logging
import traceback
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

import main
from examples import transcribe_audio_file
from src.core.exceptions import TranscriptionError
from src.core.logging_config import setup_logging
from src.stt.providers import local_whisper_provider as local
from src.stt.providers import openai_provider as cloud
from src.stt.providers import sarvam_provider as sarvam

KEY = "synthetic-key-marker"
TEXT = "synthetic-transcript-marker"
DETAIL = KEY + " " + TEXT


def assert_private(output):
    assert KEY not in output and TEXT not in output


def assert_safe_failure(action):
    with pytest.raises(TranscriptionError) as failure:
        action()
    assert_private("".join(traceback.format_exception(failure.value)))


@pytest.mark.parametrize("module,client,provider,args", [
    (cloud, "OpenAI", cloud.OpenAISpeechProvider, (KEY, "model")),
    (sarvam, "SarvamAI", sarvam.SarvamSpeechProvider, (KEY, "model")),
    (local, "WhisperModel", local.LocalWhisperSpeechProvider, ("base", "cpu", "int8")),
])
def test_mock_provider_privacy(module, client, provider, args, monkeypatch, caplog, capsys):
    caplog.set_level(logging.DEBUG, logger=module.__name__)
    constructor = Mock(side_effect=RuntimeError(DETAIL))
    monkeypatch.setattr(module, client, constructor)
    assert_safe_failure(lambda: provider(*args))
    constructor.side_effect = None
    sdk = constructor.return_value
    instance = provider(*args)
    if module is cloud:
        request = sdk.audio.transcriptions.create
        request.return_value = SimpleNamespace(text=TEXT)
        malformed = SimpleNamespace(text={"error": DETAIL})
    elif module is sarvam:
        request = sdk.speech_to_text.transcribe
        request.return_value = {"transcript": TEXT}
        malformed = {"transcript": {"error": DETAIL}}
    else:
        request = sdk.transcribe
        request.return_value = ([SimpleNamespace(text=TEXT)], None)

        def interrupted():
            yield SimpleNamespace(text=TEXT)
            raise RuntimeError(DETAIL)

        malformed = (interrupted(), None)
    assert instance.transcribe(b"synthetic") == TEXT
    request.return_value = malformed
    assert_safe_failure(lambda: instance.transcribe(b"synthetic"))
    request.side_effect = RuntimeError(DETAIL)
    assert_safe_failure(lambda: instance.transcribe(b"synthetic"))
    out, err = capsys.readouterr()
    assert_private(caplog.text + out + err)


@pytest.mark.parametrize("category", [
    "AuthenticationError", "RateLimitError", "APIConnectionError",
    "APITimeoutError", "APIStatusError", "OpenAIError",
])
def test_openai_error_categories(monkeypatch, category):
    error = type(category, (Exception,), {})
    monkeypatch.setattr(cloud, category, error)
    client = Mock()
    monkeypatch.setattr(cloud, "OpenAI", client)
    client.return_value.audio.transcriptions.create.side_effect = error(DETAIL)
    provider = cloud.OpenAISpeechProvider(KEY, "model")
    assert_safe_failure(lambda: provider.transcribe(b"synthetic"))


def test_debug_log_scope_and_cli_output(monkeypatch, caplog, capsys, tmp_path):
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.DEBUG, logger="src")
    logging.getLogger("src").setLevel(logging.INFO)
    setup_logging("DEBUG")
    logging.getLogger("src.stt.engine").debug("debug enabled")
    assert "debug enabled" in caplog.text
    for name in ("httpx", "openai", "sarvamai", "faster_whisper", "httpcore"):
        logging.getLogger(name + ".mock").warning(DETAIL)
    monkeypatch.setattr(main, "build_pipeline", Mock(side_effect=TranscriptionError(DETAIL)))
    assert main.main() == 1
    pipeline = Mock()
    pipeline.run.side_effect = TranscriptionError(DETAIL)
    monkeypatch.setattr(main, "build_pipeline", lambda: pipeline)
    assert main.main() == 1
    path = tmp_path / "synthetic.wav"
    path.write_bytes(b"synthetic")
    monkeypatch.setattr("sys.argv", ["example", str(path)])
    monkeypatch.setattr(transcribe_audio_file, "transcribe_file",
                        Mock(side_effect=[TEXT, TranscriptionError(DETAIL)]))
    assert transcribe_audio_file.main() == 0
    assert transcribe_audio_file.main() == 1
    out, err = capsys.readouterr()
    assert out.strip() == TEXT
    assert_private(caplog.text + err)
