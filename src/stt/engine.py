"""
Provider-agnostic `SpeechToTextEngine`.

Adapts any `SpeechProvider` (see `src/stt/providers/base.py`) into the
`SpeechToTextEngine` interface that `TranscriptionPipeline` depends on.
Optionally stitches overlapping chunk transcripts via `TranscriptStitcher`
to reduce likely repetitions at chunk boundaries.
"""

import io
import logging
import wave
import time
from typing import Iterator, Optional

from src.core.interfaces import SpeechToTextEngine
from src.core.models import Transcript
from src.stt.providers.base import SpeechProvider
from src.stt.stitcher import TranscriptStitcher

logger = logging.getLogger(__name__)


class SpeechProviderEngine(SpeechToTextEngine):
    """`SpeechToTextEngine` backed by an injected `SpeechProvider`."""

    def __init__(
        self,
        provider: SpeechProvider,
        stitcher: Optional[TranscriptStitcher] = None,
        deduplicate_overlaps: bool = True,
        wav_windows: bool = False,
    ) -> None:
        self._provider = provider
        self._wav_windows = wav_windows
        self._stitcher: Optional[TranscriptStitcher] = None
        if deduplicate_overlaps:
            self._stitcher = stitcher if stitcher is not None else TranscriptStitcher()

    def transcribe(self, audio_chunks: Iterator[bytes]) -> Iterator[Transcript]:
        """
        Transcribe each audio chunk via the configured provider.

        Skip empty results and chunks fully matched by the heuristic.
        Disabling deduplication bypasses even a supplied stitcher.

        Raises:
            TranscriptionError: Propagated from the underlying
                `SpeechProvider` if a request fails.
        """
        if self._stitcher:
            self._stitcher.reset()
        for idx, chunk in enumerate(audio_chunks):
            start = time.perf_counter()
            raw_text = self._provider.transcribe(chunk)
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

            if not raw_text or not raw_text.strip():
                if self._stitcher:
                    self._stitcher.reset()
                logger.debug("No speech recognized in chunk #%d; skipping.", idx)
                continue

            cleaned_raw = raw_text.strip()
            if self._stitcher is not None:
                stitched = self._stitcher.stitch(cleaned_raw)
            else:
                stitched = cleaned_raw

            if not stitched:
                logger.debug(
                    "Chunk #%d fully covered by previous overlap; skipping.",
                    idx,
                )
                continue

            frames = rate = None
            if self._wav_windows:
                with wave.open(io.BytesIO(chunk), "rb") as window:
                    frames, rate = window.getnframes(), window.getframerate()

            yield Transcript(
                audio_frames=frames,
                sample_rate_hz=rate,
                text=stitched,
                is_final=True,
                raw_text=cleaned_raw if stitched != cleaned_raw else None,
                latency_ms=elapsed_ms,
                chunk_index=idx,
            )
