"""Tests for src.audio.microphone_input.MicrophoneAudioSource."""

import io
import signal
import wave
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from src.audio.microphone_input import MicrophoneAudioSource
from src.core.exceptions import AudioCaptureError


def test_rejects_non_positive_sample_rate():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=0,
            chunk_duration_seconds=4.0,
            chunk_overlap_seconds=1.0,
        )


def test_rejects_non_positive_frames_per_buffer():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=16000,
            chunk_duration_seconds=4.0,
            chunk_overlap_seconds=1.0,
            frames_per_buffer=0,
        )


def test_rejects_non_positive_chunk_duration():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=16000,
            chunk_duration_seconds=0,
            chunk_overlap_seconds=0,
        )


def test_rejects_negative_overlap():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=16000,
            chunk_duration_seconds=4.0,
            chunk_overlap_seconds=-1.0,
        )


def test_rejects_overlap_equal_to_duration():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=16000,
            chunk_duration_seconds=4.0,
            chunk_overlap_seconds=4.0,
        )


def test_rejects_overlap_greater_than_duration():
    with pytest.raises(ValueError):
        MicrophoneAudioSource(
            sample_rate_hz=16000,
            chunk_duration_seconds=4.0,
            chunk_overlap_seconds=5.0,
        )


def test_constructs_with_valid_arguments():
    source = MicrophoneAudioSource(
        sample_rate_hz=16000,
        chunk_duration_seconds=4.0,
        chunk_overlap_seconds=1.0,
        chunk_save_dir=None,
    )
    assert source is not None


def test_disables_saving_when_save_dir_is_empty():
    source = MicrophoneAudioSource(
        sample_rate_hz=16000,
        chunk_duration_seconds=4.0,
        chunk_overlap_seconds=1.0,
        chunk_save_dir="",
    )
    assert source._chunk_save_dir is None


def test_stream_raises_audio_capture_error_when_pyaudio_missing():
    source = MicrophoneAudioSource(
        sample_rate_hz=16000,
        chunk_duration_seconds=1.0,
        chunk_overlap_seconds=0.0,
        chunk_save_dir=None,
    )
    with patch("src.audio.microphone_input.pyaudio", None):
        with pytest.raises(AudioCaptureError, match="PyAudio is not installed"):
            next(source.stream())


def test_stream_flushes_remainder_when_stopped():
    source = MicrophoneAudioSource(
        sample_rate_hz=16000,
        chunk_duration_seconds=1.0,
        chunk_overlap_seconds=0.0,
        chunk_save_dir=None,
    )

    fake_stream = MagicMock()
    fake_stream.is_active.return_value = True

    def fake_start_stream():
        # Push 0.5 seconds of PCM (16000 bytes) then stop gracefully.
        source._audio_callback(b"\x01\x00" * 8000, 8000, {}, 0)
        source.stop()

    fake_stream.start_stream.side_effect = fake_start_stream

    fake_pyaudio_instance = MagicMock()
    fake_pyaudio_instance.open.return_value = fake_stream
    fake_pyaudio_mod = SimpleNamespace(
        paInt16=8,
        paContinue=0,
        PyAudio=lambda: fake_pyaudio_instance,
    )

    with patch("src.audio.microphone_input.pyaudio", fake_pyaudio_mod):
        chunks = list(source.stream())

    assert len(chunks) == 1
    assert chunks[0].startswith(b"RIFF")
    fake_stream.close.assert_called_once()
    fake_pyaudio_instance.terminate.assert_called_once()


@pytest.fixture
def device(monkeypatch):
    instance = MagicMock()
    stream = instance.open.return_value
    stream.is_active.return_value = True
    device = SimpleNamespace(paInt16=8, paContinue=0, paComplete=1,
                             PyAudio=lambda: instance, stream=stream, instance=instance)
    monkeypatch.setattr("src.audio.microphone_input.pyaudio", device)
    return device


def _pcm(data):
    with wave.open(io.BytesIO(data), "rb") as wav:
        return wav.readframes(wav.getnframes())


def test_slow_consumer_stops_at_capacity_and_drains_in_order(device, monkeypatch):
    monkeypatch.setattr("src.audio.microphone_input._MAX_PENDING_BUFFERS", 2)
    source = MicrophoneAudioSource(8000, 4 / 8000, 0, frames_per_buffer=4)
    callback = source._audio_callback
    device.stream.start_stream.side_effect = lambda: callback(bytes(range(8)), 4, {}, 0)
    chunks = source.stream()
    assert _pcm(next(chunks)) == bytes(range(8))
    # Consumer is suspended while the producer fills the queue.
    with patch("src.audio.microphone_input.logger") as log:
        assert callback(bytes(range(8, 16)), 4, {}, 0)[1] == device.paContinue
        assert callback(bytes(range(16, 20)), 2, {}, 0)[1] == device.paContinue
        for _ in range(300):
            assert callback(b"xx", 1, {}, 0)[1] == device.paComplete
        assert not log.mock_calls
    assert source._frame_queue.qsize() == source._frame_queue.maxsize == 2
    assert _pcm(next(chunks)) == bytes(range(8, 16))
    assert _pcm(next(chunks)) == bytes(range(16, 20))
    with pytest.raises(AudioCaptureError, match="queue full.*incomplete"):
        next(chunks)
    device.stream.close.assert_called_once()
    device.instance.terminate.assert_called_once()


def test_input_status_reports_interruption_after_tail(device):
    source = MicrophoneAudioSource(8000, 1, 0)

    def produce():
        source._audio_callback(b"ab", 1, {}, 0)
        assert source._audio_callback(b"cd", 1, {}, 2)[1] == device.paComplete

    device.stream.start_stream.side_effect = produce
    chunks = source.stream()
    assert _pcm(next(chunks)) == b"ab"
    with pytest.raises(AudioCaptureError, match="interrupted"):
        next(chunks)


@pytest.mark.parametrize("force", [False, True])
def test_cli_interrupt_during_inference(device, monkeypatch, capsys, force):
    import main

    # Drive the actual CLI, pipeline, chunker, engine and console via fake I/O.
    cfg = SimpleNamespace(LOG_LEVEL="INFO", AUDIO_SAMPLE_RATE_HZ=8000,
                          AUDIO_CHUNK_DURATION_SECONDS=4 / 8000,
                          AUDIO_CHUNK_OVERLAP_SECONDS=1 / 8000,
                          AUDIO_FRAMES_PER_BUFFER=4, AUDIO_CHUNK_SAVE_DIR="",
                          STT_DEDUPLICATE_OVERLAPS=True, STT_PROVIDER="mock")
    monkeypatch.setattr(main, "config", cfg)
    previous = signal.getsignal(signal.SIGINT)
    calls = []

    def push(data):
        callback = device.instance.open.call_args.kwargs["stream_callback"]
        return callback(data, len(data) // 2, {}, 0)[1]

    def transcribe(wav):
        calls.append(_pcm(wav))
        if len(calls) == 1:
            assert push(bytes(range(8, 16))) == device.paContinue
            handler = signal.getsignal(signal.SIGINT)
            # Invoke the installed SIGINT handler without signaling pytest itself.
            handler(signal.SIGINT, None)
            assert push(b"xx") == device.paComplete
            if force:
                handler(signal.SIGINT, None)
        return f"part{len(calls)}"

    device.stream.start_stream.side_effect = lambda: push(bytes(range(8)))
    monkeypatch.setattr(main, "create_speech_provider",
                        lambda *_: SimpleNamespace(transcribe=transcribe))
    assert main.main() == (130 if force else 0)
    assert signal.getsignal(signal.SIGINT) == previous
    device.stream.close.assert_called_once()
    device.instance.terminate.assert_called_once()
    if not force:
        assert calls == [bytes(range(8)), bytes(range(6, 14)), bytes(range(12, 16))]
        assert "part3" in capsys.readouterr().out
