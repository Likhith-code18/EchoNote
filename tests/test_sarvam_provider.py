"""Tests for src.stt.providers.sarvam_provider.SarvamSpeechProvider."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from src.core.exceptions import TranscriptionError
from src.stt.providers.sarvam_provider import SarvamSpeechProvider


def test_requires_api_key_and_model():
    with pytest.raises(ValueError):
        SarvamSpeechProvider(api_key="", model="saarika:v2.5")
    with pytest.raises(ValueError):
        SarvamSpeechProvider(api_key="key", model="")


def test_transcribe_normalizes_language_and_handles_object_and_dict():
    fake_client = MagicMock()
    fake_client.speech_to_text.transcribe.side_effect = [
        SimpleNamespace(transcript="  namaste world "),
        {"transcript": "  hello india "},
    ]

    with patch("src.stt.providers.sarvam_provider.SarvamAI", return_value=fake_client):
        provider = SarvamSpeechProvider(
            api_key="key", model="saarika:v2.5", language="en"
        )
        first = provider.transcribe(b"wav1")
        second = provider.transcribe(b"wav2")

    assert first == "namaste world"
    assert second == "hello india"
    call_kwargs = fake_client.speech_to_text.transcribe.call_args_list[0].kwargs
    assert call_kwargs["language_code"] == "en-IN"
    assert call_kwargs["mode"] == "transcribe"


def test_transcribe_wraps_sdk_exception_in_transcription_error():
    fake_client = MagicMock()
    fake_client.speech_to_text.transcribe.side_effect = RuntimeError("API down")

    with patch("src.stt.providers.sarvam_provider.SarvamAI", return_value=fake_client):
        provider = SarvamSpeechProvider(api_key="key", model="saarika:v2.5")
        with pytest.raises(TranscriptionError, match="Sarvam transcription request failed"):
            provider.transcribe(b"wav")
