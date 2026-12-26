"""Tests for src.audio.file_input.WavFileAudioSource."""

import io
import wave

import pytest

from src.audio.file_input import WavFileAudioSource
from src.audio.wav_encoding import pcm_to_wav_bytes
from src.core.exceptions import AudioCaptureError


def _make_wav_bytes(duration_seconds: float = 2.5, sample_rate: int = 8000) -> bytes:
    num_samples = int(duration_seconds * sample_rate)
    pcm = b"\x01\x00" * num_samples  # 16-bit mono
    return pcm_to_wav_bytes(
        pcm, channels=1, sample_width_bytes=2, sample_rate_hz=sample_rate
    )


def test_streams_overlapping_chunks_from_wav_bytes():
    wav_bytes = _make_wav_bytes(duration_seconds=2.5, sample_rate=8000)
    source = WavFileAudioSource(
        source=wav_bytes,
        chunk_duration_seconds=1.0,
        chunk_overlap_seconds=0.5,
        read_frames_per_step=1024,
    )

    chunks = list(source.stream())

    # Step = 0.5s across 2.5s audio: [0..1], [0.5..1.5], [1.0..2.0], [1.5..2.5]. The remaining overlap contains no new frames.
    assert len(chunks) == 4
    assert source.sample_rate_hz == 8000
    assert source.duration_seconds == pytest.approx(2.5)
    for chunk in chunks:
        with wave.open(io.BytesIO(chunk), "rb") as wf:
            assert wf.getnchannels() == 1
            assert wf.getframerate() == 8000


def test_streams_from_wav_file_path(tmp_path):
    wav_path = tmp_path / "sample.wav"
    wav_path.write_bytes(_make_wav_bytes(duration_seconds=1.0, sample_rate=8000))

    source = WavFileAudioSource(
        source=wav_path,
        chunk_duration_seconds=1.0,
        chunk_overlap_seconds=0.0,
    )
    chunks = list(source.stream())
    assert len(chunks) == 1


def test_missing_or_invalid_wav_raises_audio_capture_error(tmp_path):
    missing = WavFileAudioSource(source=tmp_path / "missing.wav")
    with pytest.raises(AudioCaptureError, match="not found"):
        list(missing.stream())

    bad = WavFileAudioSource(source=b"not-a-wav-file")
    with pytest.raises(AudioCaptureError, match="Unable to read WAV"):
        list(bad.stream())


def test_fractional_windows_keep_stereo_frames_intact():
    pcm = bytes(range(44))  # 11 distinguishable stereo frames
    source = WavFileAudioSource(
        pcm_to_wav_bytes(pcm, 2, 2, 8000),
        chunk_duration_seconds=5.75 / 8000,
        chunk_overlap_seconds=1.25 / 8000,
        read_frames_per_step=3,
    )
    decoded = []
    for chunk in source.stream():
        with wave.open(io.BytesIO(chunk), "rb") as wav:
            assert (wav.getnchannels(), wav.getsampwidth()) == (2, 2)
            data = wav.readframes(wav.getnframes() + 1)
            assert len(data) == 4 * wav.getnframes()
            decoded.append(data)
    assert decoded == [pcm[:20], pcm[16:36], pcm[32:]]


@pytest.mark.parametrize("header", [b"", b"RIFF", b"RIFF123"])
def test_short_header_translates_eof(header):
    with pytest.raises(AudioCaptureError, match="Unable to read WAV"):
        list(WavFileAudioSource(header).stream())


@pytest.mark.parametrize("missing_bytes", [1, 2])
def test_truncated_pcm_payload_is_rejected(missing_bytes):
    data = _make_wav_bytes(.01)
    with pytest.raises(AudioCaptureError, match="Truncated"):
        list(WavFileAudioSource(data[:-missing_bytes]).stream())


def test_readframes_eof_is_translated(monkeypatch):
    def fail_read(self, count):
        raise EOFError("interrupted read")

    monkeypatch.setattr(wave.Wave_read, "readframes", fail_read)
    with pytest.raises(AudioCaptureError, match="Unable to read WAV"):
        list(WavFileAudioSource(_make_wav_bytes(.01)).stream())


def test_intentional_stop_flushes_new_frames_without_truncation_error():
    source = WavFileAudioSource(
        _make_wav_bytes(.01), chunk_duration_seconds=4 / 8000,
        chunk_overlap_seconds=2 / 8000, read_frames_per_step=5,
    )
    chunks = source.stream()
    next(chunks)
    source.stop()
    tail, = chunks
    with wave.open(io.BytesIO(tail), "rb") as wav:
        assert wav.getnframes() == 3
