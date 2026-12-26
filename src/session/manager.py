"""
Thread-safe session & transcript history manager.

Tracks live and completed transcription sessions, calculates live metrics
(word count, average latency, elapsed duration, activity timeline), and
persists session JSON files to disk (best-effort) so past transcriptions
remain inspectable and exportable across restarts.
"""

import json
import logging
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from src.core.models import Transcript

logger = logging.getLogger(__name__)

_SAFE_ID_RE = re.compile(r"session_[0-9]{8}_[0-9]{6}_[0-9a-f]{6,32}")


def _utc_iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _window(t: Transcript, index: int, duration: float, overlap: float, browser: bool):
    """Map the original chunk ordinal to its PCM window, including skipped chunks."""
    ordinal = t.chunk_index if t.chunk_index is not None else index
    rate = t.sample_rate_hz
    if rate and t.audio_frames is not None:
        # Web Audio rounds positive frame counts. Python sources truncate them.
        bias = 0.5 if browser else 0.0
        step = int(duration * rate + bias) - int(overlap * rate + bias)
        step = max(int(0.25 * rate + bias) if browser else 1, step)
        first = ordinal * step
        return ordinal, first / rate, (first + t.audio_frames) / rate
    start = ordinal * (duration - overlap)
    return ordinal, start, start + duration


class SessionManager:
    """Manages active transcription state and persisted session history."""

    def __init__(self, sessions_dir: Optional[str] = "sessions") -> None:
        self._lock = threading.RLock()
        self._storage_disabled = not sessions_dir
        self._sessions_dir = Path(sessions_dir) if sessions_dir else None
        if self._sessions_dir is not None:
            try:
                self._sessions_dir.mkdir(parents=True, exist_ok=True)
            except OSError:
                logger.warning("Could not create sessions directory. Using memory only.")
                self._sessions_dir = None

        self._volatile = {}
        self._active_session: Optional[Dict[str, Any]] = None
        self._active_started_monotonic: Optional[float] = None
        self._chunk_overlap_seconds: float = 1.0
        self._chunk_duration_seconds: float = 4.0
        self._activities: List[Dict[str, Any]] = [
            {
                "id": str(uuid.uuid4())[:8],
                "title": "System initialized and ready",
                "timestamp": _utc_iso_now(),
                "kind": "info",
            }
        ]

    def log_activity(self, title: str, kind: str = "info") -> Dict[str, Any]:
        entry = {
            "id": str(uuid.uuid4())[:8],
            "title": title,
            "timestamp": _utc_iso_now(),
            "kind": kind,
        }
        with self._lock:
            self._activities.insert(0, entry)
            self._activities = self._activities[:30]
        return entry

    def start_session(
        self,
        title: str,
        provider: str,
        model: str,
        language: str,
        source: str = "microphone",
        chunk_duration_seconds: float = 4.0,
        chunk_overlap_seconds: float = 1.0,
        stitching_enabled: Optional[bool] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            session_id = f"session_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex}"
            self._chunk_duration_seconds = chunk_duration_seconds
            self._chunk_overlap_seconds = chunk_overlap_seconds
            self._active_started_monotonic = time.monotonic()
            self._active_session = {
                "id": session_id,
                "title": title or "Live Meeting",
                "status": "recording",
                "source": source,
                "stitching_enabled": stitching_enabled,
                "caption_timing": "estimated_chunk_windows",
                "provider": provider,
                "model": model,
                "language": language or "auto",
                "created_at": _utc_iso_now(),
                "ended_at": None,
                "duration_seconds": 0.0,
                "word_count": 0,
                "chunk_count": 0,
                "avg_latency_ms": 0.0,
                "error": None,
                "segments": [],
                "transcript": "",
            }
            self.log_activity("Started recording", "recording")
            return self.get_active_session()

    def add_transcript(self, transcript: Transcript) -> Optional[Dict[str, Any]]:
        with self._lock:
            if self._active_session is None:
                return None

            text = transcript.text.strip()
            if not text:
                return None

            idx = len(self._active_session["segments"])
            ordinal, start_seconds, end_seconds = _window(
                transcript, idx, self._chunk_duration_seconds, self._chunk_overlap_seconds,
                self._active_session["source"] == "browser",
            )
            segment = {
                "index": idx,
                "chunk_index": ordinal,
                "text": text,
                "raw_text": transcript.raw_text,
                "is_final": transcript.is_final,
                "timestamp": transcript.timestamp.isoformat(),
                "start_seconds": start_seconds,
                "end_seconds": end_seconds,
                "latency_ms": transcript.latency_ms,
            }
            self._active_session["segments"].append(segment)
            self._active_session["chunk_count"] = len(self._active_session["segments"])

            combined_text = " ".join(
                seg["text"] for seg in self._active_session["segments"]
            ).strip()
            self._active_session["transcript"] = combined_text
            self._active_session["word_count"] = len(combined_text.split())

            latencies = [
                seg["latency_ms"]
                for seg in self._active_session["segments"]
                if seg.get("latency_ms") is not None
            ]
            if latencies:
                self._active_session["avg_latency_ms"] = round(
                    sum(latencies) / len(latencies), 1
                )

            if self._active_started_monotonic is not None:
                self._active_session["duration_seconds"] = round(
                    time.monotonic() - self._active_started_monotonic, 1
                )

            return dict(segment)

    def finish_session(self, error: Optional[str] = None) -> Optional[Dict[str, Any]]:
        with self._lock:
            if self._active_session is None:
                return None

            if self._active_started_monotonic is not None:
                self._active_session["duration_seconds"] = round(
                    time.monotonic() - self._active_started_monotonic, 1
                )
            self._active_session["ended_at"] = _utc_iso_now()
            self._active_session["status"] = "error" if error else "completed"
            self._active_session["error"] = error

            finished = dict(self._active_session)
            self._save_session(finished)

            if error:
                self.log_activity(f"Session stopped with error: {error}", "error")
            else:
                self.log_activity(
                    f"Completed session ({finished['word_count']} words)", "success"
                )

            self._active_session = None
            self._active_started_monotonic = None
            return finished

    def record_completed_session(
        self,
        title: str,
        provider: str,
        model: str,
        language: str,
        source: str,
        transcripts: List[Transcript],
        duration_seconds: Optional[float] = None,
        chunk_duration_seconds: float = 4.0,
        chunk_overlap_seconds: float = 1.0,
        stitching_enabled: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """Store a non-streaming (e.g. uploaded WAV file) transcription session."""
        session_id = f"session_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex}"
        segments: List[Dict[str, Any]] = []
        latencies: List[float] = []

        for idx, t in enumerate(transcripts):
            text = t.text.strip()
            if not text:
                continue
            ordinal, start_s, end_s = _window(
                t, idx, chunk_duration_seconds, chunk_overlap_seconds, False
            )
            if duration_seconds is not None:
                end_s = min(end_s, duration_seconds)
            if t.latency_ms is not None:
                latencies.append(t.latency_ms)
            segments.append(
                {
                    "index": len(segments),
                    "chunk_index": ordinal,
                    "text": text,
                    "raw_text": t.raw_text,
                    "is_final": t.is_final,
                    "timestamp": t.timestamp.isoformat(),
                    "start_seconds": start_s,
                    "end_seconds": end_s,
                    "latency_ms": t.latency_ms,
                }
            )

        full_text = " ".join(seg["text"] for seg in segments).strip()
        avg_latency = round(sum(latencies) / len(latencies), 1) if latencies else 0.0
        now_iso = _utc_iso_now()
        session = {
            "id": session_id,
            "title": title,
            "status": "completed",
            "source": source,
            "stitching_enabled": stitching_enabled,
            "caption_timing": "estimated_chunk_windows",
            "provider": provider,
            "model": model,
            "language": language or "auto",
            "created_at": now_iso,
            "ended_at": now_iso,
            "duration_seconds": duration_seconds or 0.0,
            "word_count": len(full_text.split()) if full_text else 0,
            "chunk_count": len(segments),
            "avg_latency_ms": avg_latency,
            "error": None,
            "segments": segments,
            "transcript": full_text,
        }
        with self._lock:
            self._save_session(session)
            self.log_activity(
                f"Transcribed '{title}' ({session['word_count']} words)", "success"
            )
        return session

    def get_active_session(self) -> Optional[Dict[str, Any]]:
        with self._lock:
            if self._active_session is None:
                return None
            snap = dict(self._active_session, segments=list(self._active_session["segments"]))
            if self._active_started_monotonic is not None:
                snap["duration_seconds"] = round(
                    time.monotonic() - self._active_started_monotonic, 1
                )
            return snap

    def get_activities(self) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._activities)

    def list_sessions(self) -> List[Dict[str, Any]]:
        sessions: List[Dict[str, Any]] = []
        with self._lock:
            if self._active_session is not None:
                sessions.append(self.get_active_session())  # type: ignore[arg-type]

            sessions.extend(self._volatile.values())
            if self._sessions_dir is not None:
                for path in self._sessions_dir.glob("*.json"):
                    if not _SAFE_ID_RE.fullmatch(path.stem) or path.stem in self._volatile or path.is_symlink():
                        continue
                    try:
                        data = json.loads(path.read_text(encoding="utf-8"))
                        if (isinstance(data, dict) and data.get("id") == path.stem
                                and isinstance(data.get("segments"), list)
                                and isinstance(data.get("transcript"), str)
                                and isinstance(data.get("title"), str)):
                            sessions.append(data)
                    except (OSError, ValueError):
                        logger.warning("Skipping unreadable session file.")
        return sorted(sessions, reverse=True, key=lambda item: (
            item.get("status") == "recording", str(item.get("ended_at") or "")
        ))

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        if not _SAFE_ID_RE.fullmatch(session_id):
            return None
        with self._lock:
            if self._active_session and self._active_session.get("id") == session_id:
                return self.get_active_session()
            if session_id in self._volatile:
                return self._volatile[session_id]
            if self._sessions_dir is None:
                return None
            path = self._sessions_dir / f"{session_id}.json"
            if path.is_symlink() or not path.is_file():
                return None
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return None

    def delete_session(self, session_id: str) -> bool:
        if not _SAFE_ID_RE.fullmatch(session_id):
            return False
        with self._lock:
            if self._active_session and self._active_session.get("id") == session_id:
                return False
            if session_id in self._volatile:
                del self._volatile[session_id]
                return True
            if self._sessions_dir is None:
                return False
            path = self._sessions_dir / f"{session_id}.json"
            if path.is_symlink() or not path.is_file():
                return False
            try:
                path.unlink()
                self.log_activity(f"Deleted session {session_id}", "info")
                return True
            except OSError:
                return False

    def _save_session(self, session: Dict[str, Any]) -> None:
        if self._sessions_dir is not None:
            path = self._sessions_dir / (session["id"] + ".json")
            # Keep the sibling temp path shorter than the final name on Windows.
            temporary = path.with_name(f"{uuid.uuid4().hex}.tmp")
            try:
                with temporary.open("x", encoding="utf-8") as output:
                    json.dump(session, output, indent=2, ensure_ascii=False)
                temporary.replace(path)
                return
            except OSError:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    logger.warning("Could not remove an incomplete session file.")
                logger.warning("Could not save session to disk.")
        session["volatile"] = True
        reason = "History storage disabled." if self._storage_disabled else "Could not save history to disk."
        session["storage_warning"] = reason + " In memory only. Export before server shutdown."
        self._volatile[session["id"]] = session
        self.log_activity(session["storage_warning"], "info" if self._storage_disabled else "error")
