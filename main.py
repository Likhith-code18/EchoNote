"""
Entry point for the Speech-to-Text subsystem.

Wires concrete implementations into the `TranscriptionPipeline` and runs it:

    Laptop Microphone -> SpeechProvider (via factory) -> Console Display

The active Speech-to-Text provider is selected by `STT_PROVIDER` in
configuration (see config.py and src/stt/providers/factory.py).

Run with:
    python main.py
Stop with Ctrl+C.
"""

import logging
import signal
import sys

from config import config
from src.audio.microphone_input import MicrophoneAudioSource
from src.core.exceptions import AudioCaptureError, CaptureInterruptedError, TranscriptionError
from src.core.logging_config import setup_logging
from src.display.console_display import ConsoleTranscriptDisplay
from src.pipeline.transcription_pipeline import TranscriptionPipeline
from src.stt.engine import SpeechProviderEngine
from src.stt.providers.factory import create_speech_provider

logger = logging.getLogger(__name__)


def build_pipeline(display=None) -> TranscriptionPipeline:
    """Construct the pipeline from configured, concrete components."""

    audio_source = MicrophoneAudioSource(
        sample_rate_hz=config.AUDIO_SAMPLE_RATE_HZ,
        chunk_duration_seconds=config.AUDIO_CHUNK_DURATION_SECONDS,
        chunk_overlap_seconds=config.AUDIO_CHUNK_OVERLAP_SECONDS,
        frames_per_buffer=config.AUDIO_FRAMES_PER_BUFFER,
        chunk_save_dir=config.AUDIO_CHUNK_SAVE_DIR,
    )

    speech_provider = create_speech_provider(config.STT_PROVIDER, config)
    stt_engine = SpeechProviderEngine(
        provider=speech_provider,
        deduplicate_overlaps=config.STT_DEDUPLICATE_OVERLAPS and config.AUDIO_CHUNK_OVERLAP_SECONDS > 0,
    )

    if display is None:
        display = ConsoleTranscriptDisplay()

    return TranscriptionPipeline(
        audio_source=audio_source,
        stt_engine=stt_engine,
        display=display,
    )


def main() -> int:
    setup_logging(config.LOG_LEVEL)

    try:
        pipeline = build_pipeline()
    except (ValueError, NotImplementedError, TranscriptionError):
        logger.error("Could not initialize provider. Check credentials, model and dependencies.")
        return 1

    stopping = False

    def request_stop(signum, frame):
        nonlocal stopping
        if stopping:
            raise KeyboardInterrupt
        stopping = True
        pipeline.stop()

    # Let the current provider call finish and consume queued audio. Raising
    # KeyboardInterrupt inside inference would unwind the source generator.
    previous = signal.signal(signal.SIGINT, request_stop)
    try:
        pipeline.run()
    except KeyboardInterrupt:
        logger.warning("Interrupted before draining. Transcript may be incomplete.")
        return 130
    except CaptureInterruptedError as exc:
        logger.error("%s", exc.public_message)
        return 1
    except AudioCaptureError:
        logger.error("Audio capture failed or interrupted. Transcript may be incomplete.")
        return 1
    except TranscriptionError:
        logger.error("Transcription failed. Check provider, credentials and connectivity.")
        return 1
    finally:
        signal.signal(signal.SIGINT, previous)
    return 0


if __name__ == "__main__":
    sys.exit(main())