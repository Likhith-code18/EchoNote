"""
FastAPI + WebSocket backend server for EchoNote AI (Speech-to-Text subsystem).

Bridges the modular Python STT pipeline (`src/`) with the React web frontend
(`frontend/`) and external HTTP/WebSocket clients without duplicating business
logic. Supports:
  - Server-side microphone capture (`TranscriptionPipeline` + `MicrophoneAudioSource`)
  - Browser-side microphone chunk streaming (`POST /api/transcribe/chunk`)
  - Batch `.wav` file transcription (`POST /api/transcribe/file`)
  - Live WebSocket transcript streaming (`WS /ws/transcripts`)
  - Session history & multi-format export (`txt`, `md`, `json`, `srt`, `vtt`)

Run with:
    python server.py
"""

import asyncio
import logging
import os
import sys
import threading
import time
from contextlib import asynccontextmanager
from copy import copy
from pathlib import Path
from typing import Any, AsyncIterator, Callable, Dict, Optional, Set

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from functools import wraps
from src.web_guard import LocalBoundary, read_wav, CHUNK_LIMIT, FILE_LIMIT
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from config import Config, config as default_config, loopback_host
from src.audio.file_input import WavFileAudioSource
from src.audio.microphone_input import MicrophoneAudioSource
from src.core.exceptions import AudioCaptureError, CaptureInterruptedError, TranscriptionError
from src.core.interfaces import TranscriptDisplay
from src.core.logging_config import setup_logging
from src.core.models import Transcript
from src.export.exporters import export_transcript
from src.pipeline.transcription_pipeline import TranscriptionPipeline
from src.session.manager import SessionManager
from src.stt.engine import SpeechProviderEngine
from src.stt.providers.base import SpeechProvider
from src.stt.providers.factory import create_speech_provider
from src.stt.stitcher import TranscriptStitcher

logger = logging.getLogger(__name__)
MIC_DRAIN_SECONDS = 15.0


def _public_session(session: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Keep recognition engine metadata in server-side history only."""
    if session is None:
        return None
    return {key: value for key, value in session.items() if key not in {"provider", "model"}}


def _active_model_name(cfg: Config) -> str:
    provider = cfg.STT_PROVIDER.strip().lower()
    if provider == "local_whisper":
        return cfg.LOCAL_WHISPER_MODEL_SIZE
    if provider == "openai":
        return cfg.OPENAI_STT_MODEL
    if provider == "sarvam":
        return cfg.SARVAM_STT_MODEL
    return "unknown"


def _stitching_enabled(cfg: Config) -> bool:
    return cfg.STT_DEDUPLICATE_OVERLAPS and cfg.AUDIO_CHUNK_OVERLAP_SECONDS > 0


def _serialize_config(cfg: Config) -> Dict[str, Any]:
    return {
        "stt_language": cfg.STT_LANGUAGE,
        "stt_deduplicate_overlaps": cfg.STT_DEDUPLICATE_OVERLAPS,
        "local_whisper_model_size": cfg.LOCAL_WHISPER_MODEL_SIZE,
        "audio_sample_rate_hz": cfg.AUDIO_SAMPLE_RATE_HZ,
        "audio_chunk_duration_seconds": cfg.AUDIO_CHUNK_DURATION_SECONDS,
        "audio_chunk_overlap_seconds": cfg.AUDIO_CHUNK_OVERLAP_SECONDS,
    }


class StartSessionRequest(BaseModel):
    title: str = "Live Meeting"
    source: str = Field(default="microphone", pattern="^(microphone|browser)$")


class ConfigUpdateRequest(BaseModel):
    # Routing and remote models belong to the host configuration.
    model_config = {"extra": "forbid"}

    stt_language: Optional[str] = None
    stt_deduplicate_overlaps: Optional[bool] = None
    local_whisper_model_size: Optional[str] = None
    audio_chunk_duration_seconds: Optional[float] = Field(default=None, gt=0.2, le=60.0)
    audio_chunk_overlap_seconds: Optional[float] = Field(default=None, ge=0.0, lt=30.0)


class _BroadcastDisplay(TranscriptDisplay):
    """Forwards live pipeline transcripts to SessionManager and WebSocket clients."""

    def __init__(self, state: "ServerState") -> None:
        self._state = state

    def show(self, transcript: Transcript) -> None:
        segment = self._state.sessions.add_transcript(transcript)
        if segment is not None:
            self._state.broadcast_from_thread(
                {
                    "type": "transcript",
                    "segment": segment,
                    "session": _public_session(self._state.sessions.get_active_session()),
                }
            )


class ServerState:
    """Encapsulates mutable server runtime state so each app instance is isolated."""

    def __init__(
        self,
        cfg: Config,
        provider_factory: Callable[[str, Config], SpeechProvider],
        sessions_dir: Optional[str],
    ) -> None:
        self.config = cfg
        self.provider_factory = provider_factory
        self.sessions = SessionManager(sessions_dir=sessions_dir)
        self.lock = threading.RLock()

        self._provider_lock = threading.Lock()
        self._cached_provider: Optional[SpeechProvider] = None
        self.next_chunk = 0
        self.pipeline_result = None
        self._browser_stitcher = TranscriptStitcher()
        self._pipeline: Optional[TranscriptionPipeline] = None
        self._pipeline_thread: Optional[threading.Thread] = None

        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.ws_clients: Set[WebSocket] = set()

    def get_provider(self) -> SpeechProvider:
        with self._provider_lock:
            if self._cached_provider is None:
                self._cached_provider = self.provider_factory(
                    self.config.STT_PROVIDER, self.config
                )
            return self._cached_provider

    def invalidate_provider(self) -> None:
        with self._provider_lock:
            self._cached_provider = None

    async def broadcast(self, payload: Dict[str, Any]) -> None:
        dead: Set[WebSocket] = set()
        for ws in list(self.ws_clients):
            try:
                await asyncio.wait_for(ws.send_json(payload), timeout=2)
            except Exception:
                dead.add(ws)
        for ws in dead:
            self.ws_clients.discard(ws)

    def broadcast_from_thread(self, payload: Dict[str, Any]) -> None:
        if self.loop is not None and self.loop.is_running():
            asyncio.run_coroutine_threadsafe(self.broadcast(payload), self.loop)


def create_app(
    app_config: Optional[Config] = None,
    provider_factory: Callable[[str, Config], SpeechProvider] = create_speech_provider,
    sessions_dir: Optional[str] = None,
) -> FastAPI:
    """Create and configure a FastAPI application instance."""
    cfg = copy(app_config) if app_config is not None else copy(default_config)
    cfg.API_HOST = loopback_host(cfg.API_HOST)
    cfg.STT_PROVIDER = cfg.STT_PROVIDER.strip().lower()
    resolved_sessions_dir = (
        sessions_dir if sessions_dir is not None else cfg.SESSIONS_DIR
    )
    if not (0.25 <= cfg.AUDIO_CHUNK_DURATION_SECONDS <= 60
            and 0 <= cfg.AUDIO_CHUNK_OVERLAP_SECONDS <= cfg.AUDIO_CHUNK_DURATION_SECONDS - 0.25):
        raise ValueError("Use a window up to 60 seconds with a step of at least 0.25 seconds.")
    state = ServerState(
        cfg=cfg,
        provider_factory=provider_factory,
        sessions_dir=resolved_sessions_dir,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        state.loop = asyncio.get_running_loop()
        try:
            yield
        finally:
            with state.lock:
                worker = state._pipeline_thread
                if worker:
                    state._pipeline.stop()
            if worker:
                await asyncio.to_thread(worker.join, MIC_DRAIN_SECONDS)
                with state.lock:
                    if worker.is_alive() and state._pipeline_thread is worker:
                        state.sessions.finish_session(error="Shutdown interrupted microphone drain.")
                        logger.warning("Microphone drain timed out during shutdown.")
            elif state.sessions.get_active_session():
                state.sessions.finish_session(error="Interrupted by server shutdown.")
            state.loop = None

    api = FastAPI(
        title="EchoNote AI — Speech-to-Text API",
        version="0.2.0",
        description="REST & WebSocket API for the Speech-to-Text Subsystem.",
        lifespan=lifespan,
    )
    api.state.server_state = state

    api.add_middleware(LocalBoundary, port=cfg.API_PORT)

    @api.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        # Default validation details may echo rejected request bodies.
        return JSONResponse({"detail": "Invalid request. Check fields and values."}, status_code=422)

    # One active capture and one cached provider per process. Keep the async
    # gate across inference, commit and notification, never the thread lock.
    gate = asyncio.Lock()

    # Only the gate owner submits provider work. Cancellation cannot stop a
    # running thread. Transfer gate release to that job and discard its result.
    pending = None

    async def provider_work(func, *args):
        nonlocal pending
        pending = asyncio.get_running_loop().run_in_executor(None, func, *args)
        return await asyncio.shield(pending)

    def release_gate(job):
        if not job.cancelled():
            job.exception()  # consume failures after requester cancellation
        gate.release()

    def serialized(handler):
        @wraps(handler)
        async def run(*args, **kwargs):
            nonlocal pending
            await gate.acquire()
            pending = None
            try:
                if state._pipeline_thread and not state.sessions.get_active_session():
                    raise HTTPException(503, "Previous microphone worker is still draining.")
                return await handler(*args, **kwargs)
            finally:
                if pending is None:
                    gate.release()
                else:
                    pending.add_done_callback(release_gate)
                    pending = None
        return run

    @api.get("/api/health")
    def get_health() -> Dict[str, Any]:
        active = state.sessions.get_active_session()
        return {
            "status": "ok",
            "recording": active is not None,
            "active_source": active.get("source") if active else None,
            "language": state.config.STT_LANGUAGE or "auto",
        }

    @api.get("/api/status")
    def get_status() -> Dict[str, Any]:
        return {
            "active_session": _public_session(state.sessions.get_active_session()),
            "activities": state.sessions.get_activities(),
            "config": _serialize_config(state.config),
            "health": get_health(),
        }

    @api.get("/api/config")
    def get_config() -> Dict[str, Any]:
        return _serialize_config(state.config)

    @api.patch("/api/config")
    @serialized
    async def update_config(payload: ConfigUpdateRequest) -> Dict[str, Any]:
        with state.lock:
            if state.sessions.get_active_session() is not None:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot change configuration while a live session is active.",
                )

            new_duration = (
                payload.audio_chunk_duration_seconds
                if payload.audio_chunk_duration_seconds is not None
                else state.config.AUDIO_CHUNK_DURATION_SECONDS
            )
            new_overlap = (
                payload.audio_chunk_overlap_seconds
                if payload.audio_chunk_overlap_seconds is not None
                else state.config.AUDIO_CHUNK_OVERLAP_SECONDS
            )
            if new_duration - new_overlap < 0.25:
                raise HTTPException(
                    status_code=422,
                    detail="Leave at least 0.25 seconds between windows.",
                )

            # Validate the combined patch before publishing any of its fields.
            current = state.config
            updated = copy(current)
            if payload.stt_language is not None:
                updated.STT_LANGUAGE = payload.stt_language.strip()
            if payload.stt_deduplicate_overlaps is not None:
                updated.STT_DEDUPLICATE_OVERLAPS = payload.stt_deduplicate_overlaps
            if payload.local_whisper_model_size is not None:
                updated.LOCAL_WHISPER_MODEL_SIZE = payload.local_whisper_model_size.strip()
            updated.AUDIO_CHUNK_DURATION_SECONDS = new_duration
            updated.AUDIO_CHUNK_OVERLAP_SECONDS = new_overlap

            model = _active_model_name(updated)
            if not model.strip():
                raise HTTPException(422, "Choose a valid transcription size.")

            state.config = updated
            if (updated.STT_LANGUAGE != current.STT_LANGUAGE
                    or model != _active_model_name(current)):
                state.invalidate_provider()

            state.sessions.log_activity("Transcription settings updated", "info")
            serialized = _serialize_config(updated)

        await state.broadcast({"type": "config_updated", "config": serialized})
        return serialized

    async def load_provider():
        try:
            return await provider_work(state.get_provider)
        except (ValueError, NotImplementedError):
            raise HTTPException(400, "Transcription is unavailable. Please contact the workspace administrator.") from None
        except Exception:
            raise HTTPException(502, "The transcription service could not start. Please try again later.") from None

    @api.post("/api/session/start")
    @serialized
    async def start_session(req: StartSessionRequest) -> Dict[str, Any]:
        if state.sessions.get_active_session() is not None:
            raise HTTPException(409, "A transcription session is already active.")
        provider = await load_provider()

        with state.lock:
            model_name = _active_model_name(state.config)
            session = state.sessions.start_session(
                title=req.title,
                provider=state.config.STT_PROVIDER,
                model=model_name,
                language=state.config.STT_LANGUAGE,
                source=req.source,
                stitching_enabled=_stitching_enabled(state.config),
                chunk_duration_seconds=state.config.AUDIO_CHUNK_DURATION_SECONDS,
                chunk_overlap_seconds=state.config.AUDIO_CHUNK_OVERLAP_SECONDS,
            )

            if req.source == "browser":
                session["capture_config"] = {
                    "rate": state.config.AUDIO_SAMPLE_RATE_HZ,
                    "duration": state.config.AUDIO_CHUNK_DURATION_SECONDS,
                    "overlap": state.config.AUDIO_CHUNK_OVERLAP_SECONDS,
                }
                state.next_chunk = 0
                state._browser_stitcher.reset()
            else:
                try:
                    audio_source = MicrophoneAudioSource(
                        sample_rate_hz=state.config.AUDIO_SAMPLE_RATE_HZ,
                        chunk_duration_seconds=state.config.AUDIO_CHUNK_DURATION_SECONDS,
                        chunk_overlap_seconds=state.config.AUDIO_CHUNK_OVERLAP_SECONDS,
                        frames_per_buffer=state.config.AUDIO_FRAMES_PER_BUFFER,
                        chunk_save_dir=state.config.AUDIO_CHUNK_SAVE_DIR,
                    )
                except ValueError:
                    message = "Invalid microphone settings."
                    state.sessions.finish_session(error=message)
                    raise HTTPException(400, message) from None

                engine = SpeechProviderEngine(
                    provider=provider,
                    wav_windows=True,
                    deduplicate_overlaps=session["stitching_enabled"],
                )
                display = _BroadcastDisplay(state)
                pipeline = TranscriptionPipeline(
                    audio_source=audio_source,
                    stt_engine=engine,
                    display=display,
                )
                state._pipeline = pipeline

                def _run_pipeline() -> None:
                    err_msg: Optional[str] = None
                    try:
                        pipeline.run()
                    except CaptureInterruptedError as exc:
                        err_msg = exc.public_message
                        logger.error("%s", err_msg)
                    except (AudioCaptureError, TranscriptionError):
                        err_msg = "Recording failed. Check your microphone and try again."
                        logger.error("%s", err_msg)
                    except Exception:  # noqa: BLE001
                        err_msg = "Unexpected pipeline error."
                        logger.error("%s", err_msg)
                    finally:
                        with state.lock:
                            state._pipeline = None
                            state._pipeline_thread = None
                            finished = state.sessions.finish_session(error=err_msg)
                            state.pipeline_result = finished
                        if finished is not None:
                            event_type = "session_error" if err_msg else "session_stopped"
                            state.broadcast_from_thread(
                                {
                                    "type": event_type,
                                    "error": err_msg,
                                    "session": _public_session(finished),
                                }
                            )

                thread = threading.Thread(target=_run_pipeline, daemon=True)

        # Complete the start notification before the worker can emit anything.
        try:
            await state.broadcast({"type": "session_started", "session": _public_session(session)})
            if req.source == "microphone":
                with state.lock:
                    state._pipeline_thread = thread
                    thread.start()
        except (asyncio.CancelledError, RuntimeError):
            with state.lock:
                state._pipeline_thread = None
                state._pipeline = None
                state.sessions.finish_session(error="Session start interrupted.")
            raise
        return _public_session(session)

    @api.post("/api/session/stop")
    @serialized
    async def stop_session(session_id: str, chunk_count: Optional[int] = Query(None, ge=0),
                           incomplete: bool = False) -> Dict[str, Any]:
        with state.lock:
            active = state.sessions.get_active_session()
            if not active or active["id"] != session_id:
                raise HTTPException(409, "Session is no longer active.")
            worker = state._pipeline_thread
            if worker is not None:
                state._pipeline.stop()
            else:
                if not incomplete and chunk_count != state.next_chunk:
                    raise HTTPException(409, "Pending chunks. Stop from the recording tab.")
                error = "Incomplete browser capture. Some audio may be missing." if incomplete else None
                finished = state.sessions.finish_session(error=error)

        if worker is not None:
            # Only the worker may finalize its session. Never clear a new session
            # because the previous provider took longer than a join timeout.
            await asyncio.to_thread(worker.join, MIC_DRAIN_SECONDS)
            if worker.is_alive():
                raise HTTPException(503, "Microphone stopped. Still draining audio. Check history before restarting.")
            return _public_session(state.pipeline_result)

        await state.broadcast({"type": "session_error" if error else "session_stopped",
                               "error": error, "session": _public_session(finished)})
        return _public_session(finished)

    @api.post("/api/transcribe/chunk")
    @serialized
    async def transcribe_chunk(
        file: UploadFile = File(...),
        session_id: str = Form(...),
        chunk_index: int = Form(..., ge=0),
    ) -> Dict[str, Any]:
        active = state.sessions.get_active_session()
        if not active or active["source"] != "browser" or active["id"] != session_id:
            raise HTTPException(409, "No matching browser session.")
        if chunk_index != state.next_chunk:
            raise HTTPException(409, f"Expected chunk {state.next_chunk}.")
        audio_bytes, frames, rate = await read_wav(file, CHUNK_LIMIT)
        provider = state.get_provider()

        start = time.perf_counter()
        try:
            raw_text = await provider_work(provider.transcribe, audio_bytes)
        except Exception:
            raise HTTPException(502, "Transcription failed. Please try again.") from None
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        state.next_chunk += 1
        cleaned = (raw_text or "").strip()
        stitched = cleaned
        if not cleaned:
            state._browser_stitcher.reset()
        elif active["stitching_enabled"]:
            stitched = state._browser_stitcher.stitch(cleaned)

        segment: Optional[Dict[str, Any]] = None
        active = state.sessions.get_active_session()
        if stitched:
            transcript = Transcript(
                text=stitched,
                is_final=True,
                raw_text=cleaned if stitched != cleaned else None,
                latency_ms=elapsed_ms,
                chunk_index=chunk_index,
                audio_frames=frames,
                sample_rate_hz=rate,
            )
            if active is not None:
                segment = state.sessions.add_transcript(transcript)
                if segment is not None:
                    await state.broadcast(
                        {
                            "type": "transcript",
                            "segment": segment,
                            "session": _public_session(state.sessions.get_active_session()),
                        }
                    )

        return {
            "text": stitched,
            "raw_text": cleaned,
            "latency_ms": elapsed_ms,
            "skipped": not bool(stitched),
            "segment": segment,
            "session": _public_session(state.sessions.get_active_session()),
        }

    @api.post("/api/transcribe/file")
    @serialized
    async def transcribe_file(
        file: UploadFile = File(...),
        title: Optional[str] = Form(default=None),
    ) -> Dict[str, Any]:
        if state.sessions.get_active_session():
            raise HTTPException(409, "Stop recording before uploading a file.")
        audio_bytes, _, _ = await read_wav(file, FILE_LIMIT)

        provider = await load_provider()

        stitching_enabled = _stitching_enabled(state.config)
        wav_source = WavFileAudioSource(
            source=audio_bytes,
            chunk_duration_seconds=state.config.AUDIO_CHUNK_DURATION_SECONDS,
            chunk_overlap_seconds=state.config.AUDIO_CHUNK_OVERLAP_SECONDS,
        )
        engine = SpeechProviderEngine(
            provider=provider,
            wav_windows=True,
            deduplicate_overlaps=stitching_enabled,
        )

        def _process() -> list[Transcript]:
            return list(engine.transcribe(wav_source.stream()))

        try:
            transcripts = await provider_work(_process)
        except AudioCaptureError:
            raise HTTPException(400, "Cannot read WAV audio.") from None
        except Exception:
            raise HTTPException(502, "Transcription failed. Please try again.") from None

        session = state.sessions.record_completed_session(
            title=(title or file.filename or "Uploaded Audio").strip(),
            provider=state.config.STT_PROVIDER,
            model=_active_model_name(state.config),
            language=state.config.STT_LANGUAGE,
            source="file_upload",
            stitching_enabled=stitching_enabled,
            transcripts=transcripts,
            duration_seconds=wav_source.duration_seconds,
            chunk_duration_seconds=state.config.AUDIO_CHUNK_DURATION_SECONDS,
            chunk_overlap_seconds=state.config.AUDIO_CHUNK_OVERLAP_SECONDS,
        )
        await state.broadcast({"type": "session_completed", "session": _public_session(session)})
        return _public_session(session)

    @api.get("/api/sessions")
    def list_sessions() -> Dict[str, Any]:
        return {"sessions": [_public_session(item) for item in state.sessions.list_sessions()]}

    @api.get("/api/sessions/{session_id}")
    def get_session(session_id: str) -> Dict[str, Any]:
        session = state.sessions.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Session not found.")
        return _public_session(session)

    @api.delete("/api/sessions/{session_id}")
    def delete_session(session_id: str) -> Dict[str, Any]:
        deleted = state.sessions.delete_session(session_id)
        if not deleted:
            raise HTTPException(
                status_code=404,
                detail="Session not found or currently active.",
            )
        return {"deleted": True, "id": session_id}

    @api.get("/api/sessions/{session_id}/export")
    def export_session(
        session_id: str,
        format: str = Query(default="txt"),
    ) -> Response:
        session = state.sessions.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Session not found.")
        try:
            content, media_type, ext = export_transcript(_public_session(session), format)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None

        return PlainTextResponse(
            content=content,
            media_type=media_type,
            headers={
                "Content-Disposition": f'attachment; filename="{session_id}.{ext}"'
            },
        )

    @api.websocket("/ws/transcripts")
    async def websocket_transcripts(websocket: WebSocket) -> None:
        await websocket.accept()
        state.ws_clients.add(websocket)
        try:
            await websocket.send_json(
                {
                    "type": "snapshot",
                    "active_session": _public_session(state.sessions.get_active_session()),
                    "activities": state.sessions.get_activities(),
                    "config": _serialize_config(state.config),
                }
            )
            while True:
                # Keep connection open and handle lightweight ping frames.
                msg = await websocket.receive_text()
                if msg == "ping":
                    await websocket.send_json({"type": "pong"})
        except WebSocketDisconnect:
            state.ws_clients.discard(websocket)
        except Exception:
            state.ws_clients.discard(websocket)

    dist_dir = Path(__file__).resolve().parent / "frontend" / "dist"
    if dist_dir.is_dir():
        api.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="frontend")

    return api


def _check_runner_options(args: list[str]) -> None:
    """Catch common direct ASGI CLI overrides before ordinary single-worker startup.

    Third-party runners own their sockets. Never rely on argument inspection
    for request authorization. LocalBoundary also checks both ASGI addresses.
    """
    runner_host = os.getenv("UVICORN_HOST", "127.0.0.1")
    if loopback_host(runner_host) != runner_host:
        raise ValueError("Use a numeric loopback address for UVICORN_HOST.")
    for i, arg in enumerate(args):
        name, equals, value = arg.partition("=")
        if name == "--host":
            host = value if equals else (args[i + 1] if i + 1 < len(args) else "")
            # An external runner would resolve localhost itself.
            if loopback_host(host) != host:
                raise ValueError("Use a numeric loopback address for --host.")
        elif name in ("--fd", "--uds", "--bind", "-b"):
            raise ValueError("External listener overrides are unsupported. Use python server.py.")


_check_runner_options(sys.argv[1:])
app = create_app()


def main() -> None:
    import uvicorn

    setup_logging(default_config.LOG_LEVEL)
    uvicorn.run(
        app,
        host=loopback_host(default_config.API_HOST),
        proxy_headers=False,
        access_log=False,
        port=default_config.API_PORT,
        reload=False,
    )


if __name__ == "__main__":
    main()
