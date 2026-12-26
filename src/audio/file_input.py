"""
WAV file implementation of `AudioSource`.

Reads an existing `.wav` file and streams it as fixed-duration, overlapping
WAV chunks using the exact same `OverlappingAudioChunker` and WAV encoding
pipeline used by `MicrophoneAudioSource`. This enables deterministic testing,
benchmarking, and offline/file-based transcription through `TranscriptionPipeline`.
"""

import io
import struct
import wave
from pathlib import Path
from typing import Iterator, Union

from src.audio.chunker import OverlappingAudioChunker
from src.audio.wav_encoding import pcm_to_wav_bytes
from src.core.exceptions import AudioCaptureError
from src.core.interfaces import AudioSource

_WAV_ERRORS = (wave.Error, EOFError, OSError, RuntimeError, struct.error, ValueError)


class WavFileAudioSource(AudioSource):
    """Streams a `.wav` file (path or raw bytes) as overlapping WAV chunks."""

    def __init__(
        self,
        source: Union[str, Path, bytes],
        chunk_duration_seconds: float = 4.0,
        chunk_overlap_seconds: float = 1.0,
        read_frames_per_step: int = 4096,
    ) -> None:
        if chunk_duration_seconds <= 0:
            raise ValueError("chunk_duration_seconds must be positive.")
        if chunk_overlap_seconds < 0:
            raise ValueError("chunk_overlap_seconds must not be negative.")
        if chunk_overlap_seconds >= chunk_duration_seconds:
            raise ValueError(
                "chunk_overlap_seconds must be strictly less than "
                "chunk_duration_seconds."
            )
        if read_frames_per_step <= 0:
            raise ValueError("read_frames_per_step must be positive.")

        self._source = source
        self._chunk_duration_seconds = chunk_duration_seconds
        self._chunk_overlap_seconds = chunk_overlap_seconds
        self._read_frames_per_step = read_frames_per_step
        self._running = True

        self.sample_rate_hz: int = 0
        self.channels: int = 0
        self.sample_width_bytes: int = 0
        self.total_frames: int = 0
        self.duration_seconds: float = 0.0

    def stop(self) -> None:
        """Stop streaming early."""
        self._running = False

    def _open_wave(self) -> wave.Wave_read:
        try:
            if isinstance(self._source, bytes):
                return wave.open(io.BytesIO(self._source), "rb")
            path = Path(self._source)
            if not path.is_file():
                raise AudioCaptureError(f"WAV file not found: {path}")
            return wave.open(str(path), "rb")
        except AudioCaptureError:
            raise
        except _WAV_ERRORS:
            raise AudioCaptureError("Unable to read WAV audio.") from None

    def stream(self) -> Iterator[bytes]:
        """Yield overlapping WAV-encoded chunks from the WAV source."""
        self._running = True
        with self._open_wave() as wav_file:
            self.channels = wav_file.getnchannels()
            self.sample_width_bytes = wav_file.getsampwidth()
            self.sample_rate_hz = wav_file.getframerate()
            self.total_frames = wav_file.getnframes()

            if self.sample_rate_hz <= 0 or self.channels <= 0 or self.sample_width_bytes <= 0:
                raise AudioCaptureError("Invalid WAV header parameters.")

            self.duration_seconds = self.total_frames / float(self.sample_rate_hz)

            frame_size = self.sample_width_bytes * self.channels
            chunk_size_bytes = frame_size * max(1, int(self._chunk_duration_seconds * self.sample_rate_hz))
            overlap_bytes = frame_size * int(self._chunk_overlap_seconds * self.sample_rate_hz)
            step_size_bytes = max(frame_size, chunk_size_bytes - overlap_bytes)

            chunker = OverlappingAudioChunker(chunk_size_bytes, step_size_bytes)

            remaining = self.total_frames * frame_size
            while self._running:
                try:
                    frames = wav_file.readframes(self._read_frames_per_step)
                except _WAV_ERRORS:
                    raise AudioCaptureError("Unable to read WAV audio.") from None
                if not frames:
                    if remaining:
                        raise AudioCaptureError("Truncated WAV audio data.")
                    break
                if len(frames) % frame_size or len(frames) > remaining:
                    raise AudioCaptureError("Truncated or misaligned WAV audio frame.")
                remaining -= len(frames)
                for pcm_chunk in chunker.add(frames):
                    yield pcm_to_wav_bytes(
                        pcm_chunk,
                        channels=self.channels,
                        sample_width_bytes=self.sample_width_bytes,
                        sample_rate_hz=self.sample_rate_hz,
                    )

            for pcm_chunk in chunker.flush():
                yield pcm_to_wav_bytes(
                    pcm_chunk,
                    channels=self.channels,
                    sample_width_bytes=self.sample_width_bytes,
                    sample_rate_hz=self.sample_rate_hz,
                )
