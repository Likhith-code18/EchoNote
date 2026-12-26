"""Tests for exporters, SessionManager, and MemoryTranscriptDisplay."""

import json

import pytest

from src.core.models import Transcript
from src.display.memory_display import MemoryTranscriptDisplay
from src.export.exporters import export_transcript
from src.session.manager import SessionManager


def _sample_session():
    return {
        "id": "session_test_1",
        "title": "Design Review",
        "created_at": "2026-01-01T10:00:00+00:00",
        "provider": "local_whisper",
        "model": "base",
        "language": "en",
        "word_count": 5,
        "transcript": "Hello team. Let us begin.",
        "segments": [
            {"index": 0, "text": "Hello team.", "start_seconds": 0.0, "end_seconds": 4.0},
            {"index": 1, "text": "Let us begin.", "start_seconds": 3.0, "end_seconds": 7.0},
        ],
    }


def test_export_all_supported_formats():
    session = _sample_session()

    txt, _, ext = export_transcript(session, "txt")
    assert ext == "txt"
    assert "Hello team. Let us begin." in txt

    md, _, ext = export_transcript(session, "md")
    assert ext == "md"
    assert "# Design Review" in md
    assert "**[00:00:03]** Let us begin." in md

    raw_json, _, ext = export_transcript(session, "json")
    assert ext == "json"
    assert json.loads(raw_json)["id"] == "session_test_1"

    srt, _, ext = export_transcript(session, "srt")
    assert ext == "srt"
    assert "00:00:00,000 --> 00:00:04,000" in srt

    vtt, _, ext = export_transcript(session, "vtt")
    assert ext == "vtt"
    assert vtt.startswith("WEBVTT")
    assert "00:00:03.000 --> 00:00:07.000" in vtt


def test_export_rejects_unknown_format():
    with pytest.raises(ValueError, match="Unsupported export format"):
        export_transcript(_sample_session(), "docx")


def test_session_manager_lifecycle_and_persistence(tmp_path):
    manager = SessionManager(sessions_dir=str(tmp_path))
    active = manager.start_session(
        title="Sprint Planning",
        provider="openai",
        model="whisper-1",
        language="en",
        source="browser",
    )
    sid = active["id"]

    manager.add_transcript(Transcript(text="Hello team", latency_ms=120.0))
    manager.add_transcript(Transcript(text="ready to start", latency_ms=80.0))

    finished = manager.finish_session()
    assert finished is not None
    assert finished["status"] == "completed"
    assert finished["word_count"] == 5
    assert finished["avg_latency_ms"] == 100.0
    assert finished["transcript"] == "Hello team ready to start"

    # Reload from disk via a fresh SessionManager instance
    reloaded = SessionManager(sessions_dir=str(tmp_path))
    listed = reloaded.list_sessions()
    assert len(listed) == 1
    assert listed[0]["id"] == sid

    # Path traversal IDs are rejected safely
    assert reloaded.get_session("../secret") is None
    assert reloaded.delete_session("../secret") is False

    assert reloaded.delete_session(sid) is True
    assert reloaded.list_sessions() == []


def test_memory_transcript_display_final_interim_and_clear():
    display = MemoryTranscriptDisplay()
    display.show(Transcript(text="hel", is_final=False))
    assert display.get_transcript() == "hel"

    display.show(Transcript(text="hello", is_final=True))
    display.show(Transcript(text="wor", is_final=False))
    assert display.get_transcript() == "hello wor"

    display.clear()
    assert display.get_transcript() == ""


def test_disabled_persistence_preserves_export_until_delete():
    manager = SessionManager(sessions_dir="")
    manager.start_session("Test", "mock", "mock", "en")
    manager.add_transcript(Transcript(text="temporary"))
    session = manager.finish_session()
    assert session["volatile"]
    assert manager.list_sessions() == [session]
    assert manager.get_session(session["id"])["transcript"] == "temporary"
    assert manager.delete_session(session["id"])
    assert manager.list_sessions() == []


def test_history_cannot_read_or_delete_unrelated_json(tmp_path):
    unrelated = tmp_path / "settings.json"
    unrelated.write_text('{"id": "settings"}', encoding="utf-8")
    manager = SessionManager(str(tmp_path))
    assert manager.list_sessions() == []
    assert manager.get_session("settings") is None
    assert not manager.delete_session("settings")
    assert unrelated.is_file()


def test_existing_short_session_ids_remain_readable(tmp_path):
    sid = "session_20261223_102030_abcdef"
    record = dict(_sample_session(), id=sid)
    (tmp_path / f"{sid}.json").write_text(json.dumps(record), encoding="utf-8")
    manager = SessionManager(str(tmp_path))
    assert manager.get_session(sid) == record
    assert manager.list_sessions() == [record]
    assert manager.delete_session(sid)


@pytest.mark.parametrize("fmt", ["srt", "vtt"])
def test_caption_export_never_invents_missing_times(fmt):
    for segments in [[], [{"text": "hello"}], [{"text": "hello", "start_seconds": 1, "end_seconds": 1}]]:
        with pytest.raises(ValueError, match="timing"):
            export_transcript({"transcript": "hello", "segments": segments}, fmt)


def test_single_sample_cue_has_minimum_millisecond():
    session = {"segments": [{"text": "tail", "start_seconds": 1, "end_seconds": 1 + 1 / 16000}]}
    assert "00:00:01,000 --> 00:00:01,001" in export_transcript(session, "srt")[0]


def test_partial_history_write_never_becomes_a_saved_session(tmp_path, monkeypatch):
    def fail_after_writing(session, output, **kwargs):
        output.write('{"transcript": "synthetic partial transcript')
        raise OSError("synthetic disk failure")

    manager = SessionManager(str(tmp_path))
    manager.start_session("Synthetic", "mock", "mock", "en")
    manager.add_transcript(Transcript(text="synthetic transcript"))
    monkeypatch.setattr("src.session.manager.json.dump", fail_after_writing)
    finished = manager.finish_session()
    assert finished["volatile"]
    assert manager.get_session(finished["id"])["transcript"] == "synthetic transcript"
    assert list(tmp_path.iterdir()) == []
    assert manager.delete_session(finished["id"])
    assert SessionManager(str(tmp_path)).list_sessions() == []
