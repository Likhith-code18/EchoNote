"""
Overlap-aware transcript stitching for overlapping audio chunks.

Because `OverlappingAudioChunker` emits consecutive audio windows that share
an overlap region (e.g. 1 second), words spoken inside that overlap typically
appear at the end of chunk N's transcript and again at the start of chunk N+1's
transcript. `TranscriptStitcher` aligns the trailing words of the accumulated
transcript with the leading words of each incoming chunk and trims the
matching prefix. Exact matches can be intentional repetitions. Partial
matches within a token and differently recognized phrases may survive.
"""

import unicodedata
from typing import List


def _normalize_token(token: str) -> str:
    """Normalize a word token for boundary comparison (lowercase, no edge punctuation)."""
    token = unicodedata.normalize("NFC", token)
    start, end = 0, len(token)
    while start < end and not (token[start].isalnum() or token[start] == "_"):
        start += 1
    while end > start:
        last = token[end - 1]
        # Combining marks can distinguish words, e.g. Hindi है and हो.
        if last.isalnum() or last == "_" or unicodedata.category(last).startswith("M"):
            break
        end -= 1
    return token[start:end].lower()


class TranscriptStitcher:
    """Trim the longest matching sequence of normalized whitespace tokens."""

    def __init__(self, max_overlap_words: int = 15) -> None:
        if max_overlap_words <= 0:
            raise ValueError("max_overlap_words must be positive.")
        self._max_overlap_words = max_overlap_words
        self._tail_normalized: List[str] = []

    def reset(self) -> None:
        """Clear accumulated boundary state for a new transcription session."""
        self._tail_normalized.clear()

    def stitch(self, chunk_text: str) -> str:
        """
        Remove any leading words from `chunk_text` that overlap with the tail
        of previously emitted transcripts, then update internal tail state.

        Returns:
            The deduplicated portion of `chunk_text` (may be empty if the
            entire chunk was already covered by the previous chunk).
        """
        tokens = chunk_text.strip().split()
        if not tokens:
            return ""

        normalized = [_normalize_token(t) for t in tokens]

        if not self._tail_normalized:
            self._update_tail(normalized)
            return " ".join(tokens)

        max_k = min(len(self._tail_normalized), len(normalized), self._max_overlap_words)
        overlap_len = 0

        for k in range(max_k, 0, -1):
            tail_slice = self._tail_normalized[-k:]
            head_slice = normalized[:k]
            if any(not tok for tok in tail_slice) or any(not tok for tok in head_slice):
                # Avoid matching pure punctuation tokens unless they carry alphanumeric text.
                if tail_slice != head_slice:
                    continue
            if tail_slice == head_slice:
                overlap_len = k
                break

        remaining_tokens = tokens[overlap_len:]
        remaining_norm = normalized[overlap_len:]

        if remaining_norm:
            self._update_tail(remaining_norm)

        return " ".join(remaining_tokens)

    def _update_tail(self, new_normalized: List[str]) -> None:
        combined = self._tail_normalized + [tok for tok in new_normalized if tok]
        self._tail_normalized = combined[-self._max_overlap_words :]
