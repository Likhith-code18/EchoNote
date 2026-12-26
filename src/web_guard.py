"""Loopback-only, same-origin HTTP and WebSocket boundary for the single-user UI."""
import io
from ipaddress import ip_address
import struct
import wave

from fastapi import HTTPException
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

CHUNK_LIMIT = 4 * 1024**2
FILE_LIMIT = 25 * 1024**2


def _local_endpoint(endpoint) -> bool:
    """Fail closed for absent, malformed, hostname or non-IP ASGI addresses."""
    if not isinstance(endpoint, (tuple, list)) or len(endpoint) != 2:
        return False
    address = endpoint[0]
    if not isinstance(address, str) or "%" in address:
        return False
    try:
        return ip_address(address).is_loopback
    except ValueError:
        return False


class LocalBoundary:
    def __init__(self, app: ASGIApp, port: int):
        self.app = app
        self.hosts = {f"{host}:{p}" for host in ("localhost", "127.0.0.1", "[::1]") for p in (port, 5173)}

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)

        headers = Headers(scope=scope)
        host = headers.get("host", "")
        origins = headers.getlist("origin")
        local = (
            _local_endpoint(scope.get("client"))
            and _local_endpoint(scope.get("server"))
            and host in self.hosts and len(headers.getlist("host")) == 1
            and headers.get("sec-fetch-site", "none") in ("same-origin", "none")
        )
        trusted = local and origins == [f"http://{host}"]
        if scope["type"] == "websocket":
            if not trusted:
                return await send({"type": "websocket.close", "code": 1008})
            return await self.app(scope, receive, send)

        async def reject(status, detail):
            await JSONResponse({"detail": detail}, status)(scope, receive, send)

        writing = scope["method"] not in ("GET", "HEAD")
        if (not local or (origins and not trusted)
                or (writing and headers.get("x-echonote") != "1")):
            return await reject(403, "Use the local EchoNote website or a trusted API client.")

        async def protected_send(message):
            if message["type"] == "http.response.start":
                message["headers"].extend([
                    (b"x-frame-options", b"DENY"),
                    (b"cross-origin-resource-policy", b"same-origin"),
                    (b"x-content-type-options", b"nosniff"),
                    (b"cache-control", b"no-store"),
                ])
            await send(message)

        if not writing:
            return await self.app(scope, receive, protected_send)

        # Bound actual bytes before multipart parsing, including chunked requests.
        limit = 65536 + {"/api/transcribe/chunk": CHUNK_LIMIT,
                         "/api/transcribe/file": FILE_LIMIT}.get(scope["path"], 0)
        length = headers.get("content-length", "0")
        if not length.isascii() or not length.isdigit() or len(length) > 12:
            return await reject(400, "Invalid Content-Length.")
        body = bytearray()
        if int(length) > limit:
            return await reject(413, "Request too large.")
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if len(body) + len(message["body"]) > limit:
                return await reject(413, "Request too large.")
            body.extend(message["body"])
            if not message.get("more_body"):
                break

        async def replay():
            if body:
                data = bytes(body)
                body.clear()
                return {"type": "http.request", "body": data}
            return {"type": "http.request", "body": b""}

        await self.app(scope, replay, protected_send)


async def read_wav(file, limit):
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"WAV exceeds {limit // 1024**2} MiB.")
    try:
        with wave.open(io.BytesIO(data), "rb") as audio:
            frames = audio.getnframes()
            rate = audio.getframerate()
            channels = audio.getnchannels()
            width = audio.getsampwidth()
            if (not frames or not 8000 <= rate <= 96000 or channels not in (1, 2)
                    or width not in (1, 2, 3, 4)
                    or frames > rate * (60 if limit == CHUNK_LIMIT else 3600)
                    or frames * channels * width > len(data)
                    or len(audio.readframes(frames + 1)) != frames * channels * width):
                raise ValueError
    except (wave.Error, EOFError, OSError, ValueError, RuntimeError, struct.error, OverflowError):
        raise HTTPException(400, "Expected a complete PCM WAV (8-96 kHz, mono or stereo) within the duration limit.") from None
    return data, frames, rate
