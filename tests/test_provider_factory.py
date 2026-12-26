"""Tests for src.stt.providers.factory.create_speech_provider."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from src.stt.providers.factory import create_speech_provider


class _FakeConfig:
    STT_LANGUAGE = "en"
    OPENAI_API_KEY = ""
    OPENAI_STT_MODEL = "whisper-1"
    SARVAM_API_KEY = ""
    SARVAM_STT_MODEL = "saarika:v2.5"
    LOCAL_WHISPER_MODEL_SIZE = "base"
    LOCAL_WHISPER_DEVICE = "cpu"
    LOCAL_WHISPER_COMPUTE_TYPE = "int8"
    LOCAL_WHISPER_BEAM_SIZE = 2
    LOCAL_WHISPER_VAD_FILTER = True
    LOCAL_WHISPER_CONDITION_ON_PREVIOUS_TEXT = False


def test_empty_provider_name_raises_value_error():
    with pytest.raises(ValueError, match="must not be empty"):
        create_speech_provider("", _FakeConfig())


def test_unknown_provider_raises_value_error():
    with pytest.raises(ValueError, match="Unknown speech provider"):
        create_speech_provider("nonexistent", _FakeConfig())


@pytest.mark.parametrize("provider_name", ["deepgram", "google", "DEEPGRAM"])
def test_planned_providers_raise_not_implemented(provider_name):
    with pytest.raises(NotImplementedError):
        create_speech_provider(provider_name, _FakeConfig())


def test_openai_requires_api_key():
    cfg = _FakeConfig()
    cfg.OPENAI_API_KEY = ""
    with pytest.raises(ValueError, match="OPENAI_API_KEY"):
        create_speech_provider("openai", cfg)


def test_sarvam_requires_api_key_and_model():
    cfg = _FakeConfig()
    with pytest.raises(ValueError, match="SARVAM_API_KEY"):
        create_speech_provider("sarvam", cfg)

    cfg.SARVAM_API_KEY = "test-sarvam-key"
    cfg.SARVAM_STT_MODEL = ""
    with pytest.raises(ValueError, match="SARVAM_STT_MODEL"):
        create_speech_provider("sarvam", cfg)


def test_creates_openai_provider_case_insensitive():
    cfg = _FakeConfig()
    cfg.OPENAI_API_KEY = "sk-test"
    with patch("src.stt.providers.openai_provider.OpenAI", MagicMock()):
        provider = create_speech_provider("  OpenAI ", cfg)
    assert provider is not None


def test_creates_sarvam_provider():
    cfg = _FakeConfig()
    cfg.SARVAM_API_KEY = "sarvam-test"
    with patch("src.stt.providers.sarvam_provider.SarvamAI", MagicMock()):
        provider = create_speech_provider("sarvam", cfg)
    assert provider is not None


def test_creates_local_whisper_provider():
    cfg = _FakeConfig()
    mock_model_cls = MagicMock(return_value=SimpleNamespace())
    with patch("src.stt.providers.local_whisper_provider.WhisperModel", mock_model_cls):
        provider = create_speech_provider("local_whisper", cfg)
    assert provider is not None
    mock_model_cls.assert_called_once_with("base", device="cpu", compute_type="int8")
