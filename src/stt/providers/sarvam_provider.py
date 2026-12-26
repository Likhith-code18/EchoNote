"""
Sarvam AI implementation of `SpeechProvider`.

Wraps the Sarvam AI Speech-to-Text API (`client.speech_to_text.transcribe`)
using the official `sarvamai` SDK. All SDK-specific exception types are
caught here and translated into `TranscriptionError`, so nothing outside
this module needs to know the `sarvamai` package exists.
"""

import io

try:
    from sarvamai import SarvamAI
except ImportError:  # pragma: no cover - optional dependency
    SarvamAI = None  # type: ignore[assignment]

from src.core.exceptions import TranscriptionError
from src.stt.providers.base import SpeechProvider

# Map common ISO-639-1 codes to Sarvam BCP-47 language codes when a short code
# is supplied via the shared STT_LANGUAGE config field.
_ISO_TO_SARVAM_BCP47 = {
    "en": "en-IN",
    "hi": "hi-IN",
    "bn": "bn-IN",
    "gu": "gu-IN",
    "kn": "kn-IN",
    "ml": "ml-IN",
    "mr": "mr-IN",
    "od": "od-IN",
    "pa": "pa-IN",
    "ta": "ta-IN",
    "te": "te-IN",
}


def _normalize_language_code(language: str) -> str:
    cleaned = language.strip()
    if not cleaned:
        return ""
    if "-" in cleaned or cleaned.lower() == "unknown":
        return cleaned
    return _ISO_TO_SARVAM_BCP47.get(cleaned.lower(), cleaned)


class SarvamSpeechProvider(SpeechProvider):
    """Transcribes audio using Sarvam AI's Speech-to-Text API."""

    def __init__(self, api_key: str, model: str, language: str = "") -> None:
        """
        Args:
            api_key: Sarvam AI API subscription key.
            model: Transcription model name (e.g. "saarika:v2.5", "saaras:v3").
            language: Optional language code (BCP-47 such as "en-IN"/"hi-IN",
                "unknown" for auto-detect, or an ISO-639-1 shorthand like "en").

        Raises:
            ValueError: If `api_key` or `model` is empty.
            TranscriptionError: If the `sarvamai` package is not installed.
        """
        if not api_key:
            raise ValueError("SarvamSpeechProvider requires a non-empty api_key.")
        if not model:
            raise ValueError("SarvamSpeechProvider requires a non-empty model.")
        if SarvamAI is None:
            raise TranscriptionError(
                "The 'sarvamai' package is not installed. Install it with: pip install sarvamai"
            )

        try:
            self._client = SarvamAI(api_subscription_key=api_key)
        except Exception:
            raise TranscriptionError("Could not initialize Sarvam client.") from None
        self._model = model
        self._language = _normalize_language_code(language)

    def transcribe(self, audio: bytes) -> str:
        audio_file = io.BytesIO(audio)
        audio_file.name = "audio.wav"

        request_kwargs = {
            "file": audio_file,
            "model": self._model,
            "mode": "transcribe",
        }
        if self._language:
            request_kwargs["language_code"] = self._language

        try:
            response = self._client.speech_to_text.transcribe(**request_kwargs)
            # Reject unexpected structured data instead of displaying its repr.
            text = response.get("transcript") if isinstance(response, dict) else response.transcript
            if text is not None and not isinstance(text, str):
                raise TypeError
            return (text or "").strip()
        except Exception:
            raise TranscriptionError("Sarvam transcription request failed.") from None
