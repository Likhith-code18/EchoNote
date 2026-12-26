"""
Shared data models used across the Speech-to-Text subsystem.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional


@dataclass(frozen=True)
class Transcript:
    """
    Represents a single piece of transcribed text.

    Attributes:
        text: The transcribed text (deduplicated/stitched when enabled).
        is_final: Whether this transcript is a final result (True) or an
            interim/partial result that may still change (False).
        timestamp: When the transcript was produced.
        raw_text: Original unstitched text returned by the provider, if
            overlap stitching modified `text`.
        latency_ms: Optional provider round-trip latency in milliseconds.
        chunk_index: Optional zero-based chunk index in the session.
    """

    text: str
    is_final: bool = True
    timestamp: datetime = field(default_factory=datetime.now)
    raw_text: Optional[str] = None
    latency_ms: Optional[float] = None
    chunk_index: Optional[int] = None
    # Encoded window length, independent of provider latency or detected speech.
    audio_frames: Optional[int] = None
    sample_rate_hz: Optional[int] = None
