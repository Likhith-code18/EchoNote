"""
Multi-format transcript exporters (TXT, Markdown, JSON, SRT, VTT).
"""

import json
import math
from typing import Any, Dict, List, Tuple


def _format_srt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms_total, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def _format_vtt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms_total, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{ms:03d}"


def export_transcript(session: Dict[str, Any], fmt: str) -> Tuple[str, str, str]:
    """
    Serialize a session dictionary into the requested export format.

    Args:
        session: Session dictionary containing `title`, `created_at`,
            `provider`, `model`, `language`, `segments`, `transcript`, etc.
        fmt: One of "txt", "md", "json", "srt", "vtt" (case-insensitive).

    Returns:
        Tuple of `(content, media_type, file_extension)`.

    Raises:
        ValueError: If `fmt` is not a supported export format.
    """
    normalized = fmt.strip().lower()
    segments: List[Dict[str, Any]] = session.get("segments", [])
    full_text = (
        session.get("transcript")
        or " ".join(seg.get("text", "").strip() for seg in segments if seg.get("text"))
    ).strip()

    if normalized == "txt":
        return full_text + ("\n" if full_text else ""), "text/plain; charset=utf-8", "txt"

    if normalized == "md":
        lines = [
            f"# {session.get('title') or 'Transcription Session'}",
            "",
            f"- **Session ID:** `{session.get('id', 'unknown')}`",
            f"- **Created:** {session.get('created_at', '')}",
            f"- **Language:** `{session.get('language') or 'auto'}`",
            f"- **Words:** {session.get('word_count', len(full_text.split()))}",
            "",
            "Caption times estimate audio windows. Individual words are untimed.",
            "",
            "## Transcript",
            "",
        ]
        if segments:
            for seg in segments:
                start = seg.get("start_seconds")
                prefix = ""
                if start is not None:
                    ts = _format_vtt_timestamp(float(start)).removesuffix(".000")
                    prefix = f"**[{ts}]** "
                lines.append(f"- {prefix}{seg.get('text', '').strip()}")
        elif full_text:
            lines.append(full_text)
        else:
            lines.append("_No speech recorded._")
        lines.append("")
        return "\n".join(lines), "text/markdown; charset=utf-8", "md"

    if normalized == "json":
        return (
            json.dumps(session, indent=2, ensure_ascii=False) + "\n",
            "application/json; charset=utf-8",
            "json",
        )

    if normalized in ("srt", "vtt"):
        blocks: List[str] = []
        if normalized == "vtt":
            blocks.append("WEBVTT\n")

        for idx, seg in enumerate(segments, start=1):
            text = (seg.get("text") or "").strip()
            if not text:
                continue
            try:
                start_s = float(seg["start_seconds"])
                end_s = float(seg["end_seconds"])
            except (TypeError, ValueError, KeyError) as exc:
                raise ValueError("Caption timing unavailable. Export TXT instead.") from exc
            if not (math.isfinite(start_s) and math.isfinite(end_s) and 0 <= start_s < end_s):
                raise ValueError("Invalid caption timing. Export TXT instead.")
            # SRT and VTT require a positive cue even for a sub-millisecond tail.
            end_s = max(end_s, (round(start_s * 1000) + 1) / 1000)

            if normalized == "srt":
                blocks.append(
                    f"{idx}\n"
                    f"{_format_srt_timestamp(start_s)} --> {_format_srt_timestamp(end_s)}\n"
                    f"{text}\n"
                )
            else:
                blocks.append(
                    f"{_format_vtt_timestamp(start_s)} --> {_format_vtt_timestamp(end_s)}\n"
                    f"{text}\n"
                )

        if not segments and full_text:
            raise ValueError("Caption timing unavailable. Export TXT instead.")

        media = "application/x-subrip; charset=utf-8" if normalized == "srt" else "text/vtt; charset=utf-8"
        return "\n".join(blocks).rstrip() + "\n", media, normalized

    raise ValueError("Unsupported export format. Supported: txt, md, json, srt, vtt.")
