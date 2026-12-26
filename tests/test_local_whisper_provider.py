"""Tests for src.stt.providers.local_whisper_provider.LocalWhisperSpeechProvider."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from src.core.exceptions import TranscriptionError
from src.stt.providers.local_whisper_provider import LocalWhisperSpeechProvider


def test_validates_arguments():
    with pytest.raises(ValueError):
        LocalWhisperSpeechProvider(model_size="", device="cpu", compute_type="int8")
    with pytest.raises(ValueError):
        LocalWhisperSpeechProvider(
            model_size="base", device="cpu", compute_type="int8", beam_size=0
        )


def test_joins_segments_from_whisper_model():
    fake_model = MagicMock()
    fake_model.transcribe.return_value = (
        [SimpleNamespace(text=" hello "), SimpleNamespace(text=" world ")],
        SimpleNamespace(language="en"),
    )
    with patch(
        "src.stt.providers.local_whisper_provider.WhisperModel",
        return_value=fake_model,
    ):
        provider = LocalWhisperSpeechProvider(
            model_size="base", device="cpu", compute_type="int8", language="en"
        )
        assert provider.transcribe(b"wav-bytes") == "hello world"


def test_wraps_runtime_errors_as_transcription_error():
    fake_model = MagicMock()
    fake_model.transcribe.side_effect = RuntimeError("decode crash")
    with patch(
        "src.stt.providers.local_whisper_provider.WhisperModel",
        return_value=fake_model,
    ):
        provider = LocalWhisperSpeechProvider(
            model_size="base", device="cpu", compute_type="int8"
        )
        with pytest.raises(TranscriptionError, match="Local Whisper transcription failed"):
            provider.transcribe(b"wav-bytes")
