"""
Microphone-based implementation of `AudioSource`.

Captures audio continuously from the laptop's default input device using
PyAudio directly, and emits fixed-duration, overlapping WAV chunks.

A bounded callback queue separates the audio device from inference. If
capture cannot keep up, stop at the first gap and report incomplete audio
after draining the contiguous prefix. No disk or log I/O in the callback.
"""

import logging
import queue
from datetime import datetime
from pathlib import Path
from typing import Iterator, Optional

try:
    import pyaudio
except ImportError:  # pragma: no cover - optional in non-mic / CI environments
    pyaudio = None

from src.audio.chunker import OverlappingAudioChunker
from src.audio.wav_encoding import pcm_to_wav_bytes
from src.core.exceptions import AudioCaptureError, CaptureInterruptedError
from src.core.interfaces import AudioSource

logger = logging.getLogger(__name__)

# 16-bit PCM is the standard, widely-supported format for speech capture
# and is what every major Speech-to-Text API expects.
_SAMPLE_WIDTH_BYTES = 2
_CHANNELS = 1

# At 16 kHz with 1024 frames per callback, 256 buffers hold 16.384 seconds.
_MAX_PENDING_BUFFERS = 256


class MicrophoneAudioSource(AudioSource):
    """
    Captures audio from the laptop microphone as overlapping WAV chunks.

    Each chunk is also written to disk as a standalone `.wav` file (if
    `chunk_save_dir` is set), which is useful both for debugging
    transcription quality and as a raw audio archive of the session.
    """

    def __init__(
        self,
        sample_rate_hz: int,
        chunk_duration_seconds: float,
        chunk_overlap_seconds: float,
        frames_per_buffer: int = 1024,
        chunk_save_dir: Optional[str] = None,
    ) -> None:
        """
        Args:
            sample_rate_hz: Capture sample rate, in Hz.
            chunk_duration_seconds: Length of each emitted audio chunk.
            chunk_overlap_seconds: How much consecutive chunks overlap.
                Must be strictly less than `chunk_duration_seconds`.
            frames_per_buffer: PyAudio's internal callback buffer size, in
                frames. Smaller values reduce latency and buffering delay
                at a small CPU-overhead cost; 1024 is a safe default at
                16 kHz.
            chunk_save_dir: Directory to save each chunk as a `.wav` file.
                Pass `None` (or an empty string) to disable saving to
                disk entirely.

        Raises:
            ValueError: If `sample_rate_hz`, `frames_per_buffer`, or
                `chunk_duration_seconds` is non-positive, or if
                `chunk_overlap_seconds` is negative or >= `chunk_duration_seconds`.
        """
        if sample_rate_hz <= 0:
            raise ValueError("sample_rate_hz must be positive.")
        if frames_per_buffer <= 0:
            raise ValueError("frames_per_buffer must be positive.")
        if chunk_duration_seconds <= 0:
            raise ValueError("chunk_duration_seconds must be positive.")
        if chunk_overlap_seconds < 0:
            raise ValueError("chunk_overlap_seconds must not be negative.")
        if chunk_overlap_seconds >= chunk_duration_seconds:
            raise ValueError(
                "chunk_overlap_seconds must be strictly less than "
                "chunk_duration_seconds."
            )

        self._sample_rate_hz = sample_rate_hz
        self._chunk_duration_seconds = chunk_duration_seconds
        self._chunk_overlap_seconds = chunk_overlap_seconds
        self._frames_per_buffer = frames_per_buffer

        self._chunk_save_dir = self._prepare_save_dir(chunk_save_dir)

        chunk_size_bytes = self._seconds_to_bytes(chunk_duration_seconds)
        step_size_bytes = chunk_size_bytes - self._seconds_to_bytes(
            chunk_overlap_seconds
        )
        self._chunker = OverlappingAudioChunker(chunk_size_bytes, step_size_bytes)

        self._frame_queue: "queue.Queue[bytes]" = queue.Queue(maxsize=_MAX_PENDING_BUFFERS)
        self._capture_error = None
        self._running = True

    def _seconds_to_bytes(self, seconds: float) -> int:
        frames = int(seconds * self._sample_rate_hz)
        return frames * _SAMPLE_WIDTH_BYTES * _CHANNELS

    @staticmethod
    def _prepare_save_dir(chunk_save_dir: Optional[str]) -> Optional[Path]:
        if not chunk_save_dir:
            return None
        path = Path(chunk_save_dir)
        try:
            path.mkdir(parents=True, exist_ok=True)
        except OSError:
            logger.warning("Could not create audio archive. Skipping WAV copies.")
            return None
        return path

    def _audio_callback(self, in_data, frame_count, time_info, status_flags):
        if not self._running:
            return (None, pyaudio.paComplete)
        if status_flags:
            self._capture_error = "Microphone input interrupted. Transcript incomplete."
        else:
            try:
                self._frame_queue.put_nowait(in_data)
                return (None, pyaudio.paContinue)
            except queue.Full:
                self._capture_error = (
                    "Microphone queue full. Capture stopped because transcription "
                    "fell behind. Transcript incomplete."
                )
        self._running = False
        return (None, pyaudio.paComplete)

    def stream(self) -> Iterator[bytes]:
        """
        Yield fixed-duration, overlapping WAV-encoded audio chunks.

        Runs indefinitely until the caller stops iterating (e.g. on
        `KeyboardInterrupt` or `stop()`) or an unrecoverable audio device error
        occurs. Capture stops on overload and drains accepted buffers.

        Raises:
            AudioCaptureError: If PyAudio is unavailable, the microphone cannot
                be opened, or a device-level error occurs during capture.
        """
        if pyaudio is None:
            raise AudioCaptureError(
                "PyAudio is not installed. Install PyAudio (and PortAudio on Linux/macOS) "
                "to capture audio from a microphone."
            )

        if not self._running:
            return
        try:
            pyaudio_instance = pyaudio.PyAudio()
        except Exception:
            raise AudioCaptureError("Could not initialize PyAudio.") from None

        try:
            stream = pyaudio_instance.open(
                format=pyaudio.paInt16,
                channels=_CHANNELS,
                rate=self._sample_rate_hz,
                input=True,
                frames_per_buffer=self._frames_per_buffer,
                start=False,
                stream_callback=self._audio_callback,
            )
        except Exception:
            pyaudio_instance.terminate()
            raise AudioCaptureError("Unable to open microphone stream.") from None

        chunk_index = 0

        try:
            stream.start_stream()
            logger.info(
                "Listening (chunk=%.1fs, overlap=%.1fs). Press Ctrl+C to stop.",
                self._chunk_duration_seconds,
                self._chunk_overlap_seconds,
            )

            while self._running:
                try:
                    frame = self._frame_queue.get(timeout=0.5)
                except queue.Empty:
                    if self._running and not stream.is_active():
                        self._capture_error = "Microphone stopped unexpectedly. Transcript incomplete."
                        self._running = False
                    continue

                for pcm_chunk in self._chunker.add(frame):
                    yield self._finalize_chunk(pcm_chunk, chunk_index)
                    chunk_index += 1

            if stream.is_active():
                try:
                    stream.stop_stream()
                except OSError:
                    self._capture_error = self._capture_error or "Microphone stop failed. Transcript incomplete."
            # Drain any frames already queued before stop() took effect,
            # then flush the final partial chunk so no trailing speech is lost.
            while True:
                try:
                    frame = self._frame_queue.get_nowait()
                except queue.Empty:
                    break
                for pcm_chunk in self._chunker.add(frame):
                    yield self._finalize_chunk(pcm_chunk, chunk_index)
                    chunk_index += 1

            for pcm_chunk in self._chunker.flush():
                yield self._finalize_chunk(pcm_chunk, chunk_index)
                chunk_index += 1

            if self._capture_error:
                raise CaptureInterruptedError(self._capture_error)

        except AudioCaptureError:
            raise
        except Exception:
            raise AudioCaptureError("Microphone capture failed.") from None
        finally:
            self._close_stream(stream, pyaudio_instance)

    def _finalize_chunk(self, pcm_chunk: bytes, chunk_index: int) -> bytes:
        """Encode a raw PCM chunk as WAV, save it to disk, and return it."""
        wav_bytes = pcm_to_wav_bytes(
            pcm_chunk,
            channels=_CHANNELS,
            sample_width_bytes=_SAMPLE_WIDTH_BYTES,
            sample_rate_hz=self._sample_rate_hz,
        )
        logger.debug(
            "Built audio chunk #%d (%d bytes, %.2fs).",
            chunk_index,
            len(wav_bytes),
            len(pcm_chunk) / (self._sample_rate_hz * _SAMPLE_WIDTH_BYTES * _CHANNELS),
        )
        self._save_chunk(wav_bytes, chunk_index)
        return wav_bytes

    def _save_chunk(self, wav_bytes: bytes, chunk_index: int) -> None:
        if self._chunk_save_dir is None:
            return
        filename = f"chunk_{chunk_index:06d}_{datetime.now():%Y%m%d_%H%M%S_%f}.wav"
        path = self._chunk_save_dir / filename
        try:
            path.write_bytes(wav_bytes)
        except OSError:
            # Failing to save a debug copy to disk should never interrupt
            # a live transcription session.
            logger.warning("Could not save audio chunk.")

    def stop(self) -> None:
        """
        Stop microphone capture gracefully.

        The stream() loop checks this flag and exits naturally,
        allowing the existing cleanup logic in the finally block
        to close the microphone and terminate PyAudio.
        """
        # Also called by the CLI signal handler. Avoid logging or acquiring locks.
        self._running = False

    @staticmethod
    def _close_stream(stream, pyaudio_instance: "pyaudio.PyAudio") -> None:
        try:
            if stream.is_active():
                stream.stop_stream()
        except Exception:
            logger.debug("Error while stopping audio stream.")
        try:
            stream.close()
        except Exception:  # noqa: BLE001 - best-effort cleanup, never fatal
            logger.debug("Error while closing audio stream.")
        finally:
            pyaudio_instance.terminate()
