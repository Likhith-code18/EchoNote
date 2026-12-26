"""
Logging configuration for the Speech-to-Text subsystem.

Called once, at application startup, so every module can simply do
`logging.getLogger(__name__)` and rely on consistent formatting/level.
"""

import logging


def setup_logging(level: str = "INFO") -> None:
    """
    Keep verbose logging scoped to application modules.

    Args:
        level: Logging level name (e.g. "DEBUG", "INFO", "WARNING").
            Falls back to INFO if the value is not a recognized level.
    """
    resolved_level = logging.getLevelName(level.upper())
    if not isinstance(resolved_level, int) or resolved_level == logging.NOTSET:
        resolved_level = logging.INFO
    logging.basicConfig(
        level=logging.WARNING,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )
    for name in ("src", "__main__", "server", "main", "examples.transcribe_audio_file"):
        logging.getLogger(name).setLevel(resolved_level)

    # SDKs may log request headers, response bodies and retry exceptions.
    # Stop propagation even for child loggers with their own debug levels.
    for name in ("openai", "sarvamai", "httpcore", "httpx", "faster_whisper",
                 "huggingface_hub", "python_multipart", "multipart"):
        sdk = logging.getLogger(name)
        sdk.propagate = False
        if not sdk.handlers:
            sdk.addHandler(logging.NullHandler())
