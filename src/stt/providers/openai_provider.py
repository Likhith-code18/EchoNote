"""
OpenAI implementation of `SpeechProvider`.

Wraps the OpenAI Audio Transcriptions API (`client.audio.transcriptions`)
using the official `openai` SDK. All SDK-specific exception types are
caught here and translated into `TranscriptionError`, so nothing outside
this module needs to know the `openai` package exists.
"""

import io

try:
    from openai import (
        APIConnectionError,
        APIStatusError,
        APITimeoutError,
        AuthenticationError,
        OpenAI,
        OpenAIError,
        RateLimitError,
    )
except ImportError:  # pragma: no cover - optional dependency
    class _MissingSDKError(Exception):
        pass

    APIConnectionError = _MissingSDKError  # type: ignore[misc,assignment]
    APIStatusError = _MissingSDKError  # type: ignore[misc,assignment]
    APITimeoutError = _MissingSDKError  # type: ignore[misc,assignment]
    AuthenticationError = _MissingSDKError  # type: ignore[misc,assignment]
    OpenAI = None  # type: ignore[assignment]
    OpenAIError = _MissingSDKError  # type: ignore[misc,assignment]
    RateLimitError = _MissingSDKError  # type: ignore[misc,assignment]

from src.core.exceptions import TranscriptionError
from src.stt.providers.base import SpeechProvider


class OpenAISpeechProvider(SpeechProvider):
    """Transcribes audio using OpenAI's Audio Transcriptions API."""

    def __init__(self, api_key: str, model: str, language: str = "") -> None:
        """
        Args:
            api_key: OpenAI API key.
            model: Transcription model name (e.g. "whisper-1",
                "gpt-4o-transcribe").
            language: Optional ISO-639-1 language code (e.g. "en") to hint
                the model with. Leave empty to let the model auto-detect.

        Raises:
            ValueError: If `api_key` or `model` is empty.
            TranscriptionError: If the `openai` package is not installed.
        """
        if not api_key:
            raise ValueError("OpenAISpeechProvider requires a non-empty api_key.")
        if not model:
            raise ValueError("OpenAISpeechProvider requires a non-empty model.")
        if OpenAI is None:
            raise TranscriptionError(
                "The 'openai' package is not installed. Install it with: pip install openai"
            )

        try:
            self._client = OpenAI(api_key=api_key)
        except Exception:
            raise TranscriptionError("Could not initialize OpenAI client.") from None
        self._model = model
        self._language = language

    def transcribe(self, audio: bytes) -> str:
        audio_file = io.BytesIO(audio)
        # The OpenAI SDK infers the audio format from the filename
        # extension, so a real file object isn't required - a named
        # in-memory buffer is enough.
        audio_file.name = "audio.wav"

        request_kwargs = {"model": self._model, "file": audio_file}
        if self._language:
            request_kwargs["language"] = self._language

        try:
            response = self._client.audio.transcriptions.create(**request_kwargs)
            text = response.text
            if text is not None and not isinstance(text, str):
                raise TypeError
            return (text or "").strip()
        except AuthenticationError:
            raise TranscriptionError(
                "OpenAI authentication failed - check OPENAI_API_KEY"
            ) from None
        except RateLimitError:
            raise TranscriptionError("OpenAI rate limit exceeded.") from None
        except (APIConnectionError, APITimeoutError):
            raise TranscriptionError("Could not reach the OpenAI API.") from None
        except APIStatusError:
            raise TranscriptionError("OpenAI API returned an error.") from None
        except OpenAIError:
            raise TranscriptionError("OpenAI transcription request failed.") from None
        except Exception:
            raise TranscriptionError("OpenAI transcription failed.") from None
