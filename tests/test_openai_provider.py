"""Tests for src.stt.providers.openai_provider.OpenAISpeechProvider."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from src.core.exceptions import TranscriptionError
from src.stt.providers.openai_provider import OpenAISpeechProvider


def test_requires_api_key():
    with pytest.raises(ValueError):
        OpenAISpeechProvider(api_key="", model="whisper-1")


def test_requires_model():
    with pytest.raises(ValueError):
        OpenAISpeechProvider(api_key="test-key", model="")


def test_constructs_and_transcribes_with_mock_client():
    fake_client = MagicMock()
    fake_client.audio.transcriptions.create.return_value = SimpleNamespace(
        text="  hello world  "
    )
    with patch("src.stt.providers.openai_provider.OpenAI", return_value=fake_client):
        provider = OpenAISpeechProvider(
            api_key="test-key", model="whisper-1", language="en"
        )
        result = provider.transcribe(b"RIFF....")

    assert result == "hello world"
    call_kwargs = fake_client.audio.transcriptions.create.call_args.kwargs
    assert call_kwargs["model"] == "whisper-1"
    assert call_kwargs["language"] == "en"


def test_missing_openai_package_raises_transcription_error():
    with patch("src.stt.providers.openai_provider.OpenAI", None):
        with pytest.raises(TranscriptionError, match="openai"):
            OpenAISpeechProvider(api_key="test-key", model="whisper-1")
