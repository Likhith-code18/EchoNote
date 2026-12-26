"""Tests for overlap-aware TranscriptStitcher and SpeechProviderEngine integration."""

import pytest

from src.stt.engine import SpeechProviderEngine
from src.stt.providers.base import SpeechProvider
from src.stt.stitcher import TranscriptStitcher


class _StubProvider(SpeechProvider):
    def __init__(self, responses):
        self._iter = iter(responses)

    def transcribe(self, audio: bytes) -> str:
        return next(self._iter)


def test_rejects_non_positive_max_overlap_words():
    with pytest.raises(ValueError):
        TranscriptStitcher(max_overlap_words=0)


def test_stitch_removes_overlapping_boundary_words_ignoring_case_and_punct():
    stitcher = TranscriptStitcher()

    assert stitcher.stitch("Welcome to the quarterly meeting.") == "Welcome to the quarterly meeting."
    assert stitcher.stitch("Quarterly meeting, let's review the roadmap") == "let's review the roadmap"
    assert stitcher.stitch("review the roadmap and timeline.") == "and timeline."


@pytest.mark.parametrize("first,second", [("है", "हो"), ("ಮನೆ", "ಮನು")])
def test_stitch_keeps_distinct_vowel_signs(first, second):
    stitcher = TranscriptStitcher()
    assert stitcher.stitch(first + ".") == first + "."
    assert stitcher.stitch(second) == second
    assert stitcher.stitch(second + "!") == ""


def test_stitch_matches_canonically_equivalent_text_without_rewriting_output():
    stitcher = TranscriptStitcher()
    assert stitcher.stitch("Café") == "Café"
    assert stitcher.stitch("cafe\u0301, the\u0301") == "the\u0301"


def test_stitch_returns_empty_when_chunk_fully_covered_by_previous_tail():
    stitcher = TranscriptStitcher()
    assert stitcher.stitch("hello everyone welcome") == "hello everyone welcome"
    assert stitcher.stitch("everyone welcome") == ""


def test_stitch_reset_clears_boundary_context():
    stitcher = TranscriptStitcher()
    stitcher.stitch("hello world")
    stitcher.reset()
    assert stitcher.stitch("world again") == "world again"


def test_engine_deduplicates_overlaps_and_records_raw_text():
    provider = _StubProvider(
        ["We should ship today.", "Ship today, and monitor logs.", "   "]
    )
    engine = SpeechProviderEngine(provider, deduplicate_overlaps=True)

    results = list(engine.transcribe(iter([b"c1", b"c2", b"c3"])))

    assert len(results) == 2
    assert results[0].text == "We should ship today."
    assert results[0].raw_text is None
    assert results[1].text == "and monitor logs."
    assert results[1].raw_text == "Ship today, and monitor logs."
    assert results[1].latency_ms is not None


def test_engine_can_disable_overlap_deduplication():
    provider = _StubProvider(["hello world", "world again"])
    engine = SpeechProviderEngine(provider, deduplicate_overlaps=False)

    results = list(engine.transcribe(iter([b"c1", b"c2"])))
    assert [r.text for r in results] == ["hello world", "world again"]


@pytest.mark.parametrize("chunks,expected", [
    (["Go", "go now"], ["Go", "now"]),
    (["yes", "yes"], ["yes"]),
    (["ice cream", "I scream today"], ["ice cream", "I scream today"]),
    (["\u4eca\u5929\u5929\u6c14", "\u5929\u6c14\u5f88\u597d"],
     ["\u4eca\u5929\u5929\u6c14", "\u5929\u6c14\u5f88\u597d"]),
    (["yes", "", "yes"], ["yes", "yes"]),
])
def test_boundary_tradeoffs_and_explicit_opt_out(chunks, expected):
    for enabled in (True, False):
        engine = SpeechProviderEngine(_StubProvider(chunks), stitcher=TranscriptStitcher(),
                                      deduplicate_overlaps=enabled)
        results = list(engine.transcribe(iter([b"synthetic"] * len(chunks))))
        assert [item.text for item in results] == (expected if enabled else list(filter(None, chunks)))
