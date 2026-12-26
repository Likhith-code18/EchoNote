# Speech-to-Text Subsystem (EchoNote AI)

Speech-to-Text (STT) subsystem for the Smart Conference Room Speech
Transcription System.

## Try EchoNote

[Open the live EchoNote demo](https://echonote-vercel.vercel.app/).

Open a transcript to explore **Study Mode**, flashcards, quizzes, interactive mind maps, translated notes, meeting tasks, chapter navigation and PDF export. Ask a spoken question or inspect source passages in Proof Mode. See [features, limitations and local setup](frontend/README.md#study-and-meeting-tools).

The public demo accepts WAV files, browser-decodable MP4 and WebM audio tracks, and browser microphone recordings without a sign-in. Its server sends audio to Groq for Whisper Large V3 transcription. The browser does not download transcription model weights. Transcript history stays in the browser.

Open **Ask AI** in Transcribe or History to ask about the selected transcript, summarize a lesson, get suggestions or write a fictional story. Use **Read aloud** below an answer to hear just that answer. For Kannada, Hindi and Bengali, the reply uses the current question’s language even when the transcript or previous turn is in a different language. Choose Satvik or Charvi and set a speed before playing. Starting another answer stops the previous one. Playback uses the same on-device voice engine as Text to Speech.

Each question sends the open transcript, question and up to two recent exchanges to the server for Groq processing. Longer transcripts use labeled excerpts. Requests above 120,000 bytes are rejected. The assistant uses text, so it cannot interpret visual content or tone of voice. Check important details against the recording.

Use **Text to Speech** to type or paste text, or **Read aloud** on a completed transcript. Choose a voice and speed before playing. Auto uses transcript language, writing system hints and browser language. For languages sharing a script, pick a matching voice manually. For Hindi, Bengali, Kannada, Tamil, Telugu, Malayalam, Gujarati, Marathi, Punjabi and Odia, select Satvik or Charvi from [Oomni Mithi Tiny](https://huggingface.co/Oomni/mithi-tiny) (Apache-2.0). Both also offer Indian English. Auto prefers Satvik for supported Indian scripts. Choose the language manually for shared scripts and use native spelling for best results. Opening Text to Speech or a supported transcript prepares the voices in the background unless Data Saver is enabled. The initial model package is about 13 MB plus runtime files. Browser caching speeds up later visits, and the engine stays ready for five minutes after playback. The neural voices process text on the device.

Basic voices use the [eSpeak NG CLI](https://github.com/ianmarmour/espeak-ng.js) (GPL-3.0-or-later, version 1.0.2) from jsDelivr. They cover five additional languages and provide a fallback when automatic neural playback fails. Online voices may send text to their provider.

See the [frontend deployment instructions](frontend/README.md) for configuring the hosted transcription route.

## Scope

This repository owns **only** the Speech-to-Text subsystem:

```
Presenter / WAV File / Browser Mic
   |
AudioSource (PyAudio Mic / WavFileAudioSource / Browser WAV Chunks)
   |
OverlappingAudioChunker -> WAV Encoding
   |
SpeechProviderEngine + TranscriptStitcher (Local Whisper / OpenAI / Sarvam AI)
   |
TranscriptDisplay (Console / FastAPI WebSocket + React UI)
```

- **Milestone 1**: microphone capture, a runnable pipeline, console display.
- **Milestone 2**: a pluggable Speech-to-Text provider layer (`SpeechProvider`
  interface, OpenAI, Local Whisper, and Sarvam AI providers, plus a factory
  for Deepgram / Google Speech-to-Text later).
- **Milestone 3**: continuous overlapping-chunk capture via PyAudio callbacks,
  fixing audio loss during transcription and clipped/quiet speech.
- **Milestone 4**: overlap-aware boundary stitching (`TranscriptStitcher`),
  `WavFileAudioSource`, multi-format exporters (`txt`, `md`, `json`, `srt`,
  `vtt`), session history persistence, FastAPI + WebSocket backend (`server.py`),
  and an interactive EchoNote AI React web dashboard (`frontend/`).

## Design Decisions

### Continuous overlapping microphone capture

The original capture used `speech_recognition`'s `recognizer.listen()` in
a loop, pausing the microphone during every API round-trip and risking
dropping quiet speech via energy thresholds. Capture now runs on PyAudio's
callback API on PortAudio's own thread, feeding a bounded queue while
`OverlappingAudioChunker` (`src/audio/chunker.py`) slices fixed-duration,
overlapping windows to reduce clipping at boundaries.

During CLI capture, press Ctrl+C once to request a graceful stop. The signal
handler tells the microphone to stop accepting new buffers. The current
provider call can finish, then the pipeline processes accepted buffers in
order. It sends a final partial window only if it contains new samples
beyond the retained overlap. This can take time. A stalled provider may
prevent completion, and a provider error can leave audio unprocessed.
A second Ctrl+C requests a forced exit (130) and can discard pending speech.

The callback uses a non-waiting enqueue and performs no logging. The limit is
256 buffers, about 16.4 seconds or 512 KiB of PCM at the defaults. On overflow
or a device status flag, capture stops at the gap. Accepted audio drains before
an incomplete transcript error appears in the CLI or web session. A blocked
provider can delay this notification. Audio after the gap cannot be recovered.

### Overlap-aware transcript stitching (`TranscriptStitcher`)

With overlapping audio, stitching is on by default. It splits text on
whitespace and trims the longest matching prefix against the accumulated
tail (up to 15 tokens). Matching is exact after lowercasing and stripping
edge punctuation. It uses no audio timestamps or language segmentation.

- "Go" followed by "go now" becomes "Go now", even if both were spoken.
- "Ice cream" followed by "I scream" keeps both recognitions. Partial
  overlaps within an unspaced Chinese phrase also remain. Identical whole
  tokens can still match.
- A partially trimmed segment retains its pre-stitch text in `raw_text`.
  A fully matched chunk produces no segment or recoverable raw text.
  A silent provider result resets boundary matching.

To preserve repetitions, uncheck **Settings > Overlap Transcript Stitching**
and save before recording or uploading. Set `STT_DEDUPLICATE_OVERLAPS=false`
before startup for the CLI and web default. Each nonempty recognition is
then kept with surrounding whitespace trimmed, including duplicate speech
from overlapping audio. Zero audio overlap also bypasses stitching in the
CLI and web app. Changing this setting cannot restore earlier omissions.
Live Meeting shows the effective stitching setting saved with the displayed
session. Older records without this field show unknown.

### Privacy and retention

Get participants' consent before recording or uploading. Only use a trusted
computer and browser profile. Browser capture sends WAV chunks to this
server. Local Whisper processes audio on this computer. On first use of
each model, faster-whisper may download model weights from Hugging Face
and cache them on disk. Loading can still contact Hugging Face with a
cached model because the app does not enforce local-only loading. If you
require offline operation, provision the model in advance and verify it
with outbound access blocked. Deleting session history leaves the model
cache intact. OpenAI and Sarvam receive audio for processing when selected. Check the provider's
terms and retention settings before sending sensitive material. Keep keys in
the server environment or untracked .env file. Never put keys in Vite settings.

- Server microphone WAV copies are **off by default**. Setting
  `AUDIO_CHUNK_SAVE_DIR=audio_chunks` enables them for the CLI and the web app's
  Server Mic mode. Existing .env settings still apply. Browser and file
  uploads may use temporary multipart files. The app does not archive them.
- By default, finalized web sessions include plaintext transcripts, trimmed
  segments' raw text, titles, timestamps and model metadata in `sessions/`.
  The CLI does not create web history. There is no automatic expiry or encryption. History > Delete removes the
  session JSON or memory record after confirmation. A deleted file is not securely erased. Clear view only hides the displayed transcript.
  Delete separate WAV archives, downloaded exports, logs and backups yourself.
  Activity titles can remain in process memory until displaced or restart.
- Set `SESSIONS_DIR=` for memory-only history. If the history directory
  cannot be created or a write fails, the session remains available in this
  process with `volatile: true` and a `storage_warning`. Live Meeting and
  History show the warning. The activity log distinguishes a disk failure
  from deliberately disabled storage. A completed transcription can still
  be unsaved. Export before server shutdown or restart. Check the history directory for leftover temporary files after disk errors
  or a sudden shutdown. Restoring permissions does not retry past saves.
  Use private storage outside the web root. Custom directories need their own
  ignore and access rules. Avoid sharing logs and console transcripts.

### Logging and diagnostic privacy

The CLI and file example intentionally print recognized speech to stdout.
Treat terminal scrollback, redirected output, API responses, WebSocket events,
exports and browser developer tools as private. Keep credentials out of
URLs, filenames, session titles and model settings.

The bundled launchers scope `LOG_LEVEL=DEBUG` to application diagnostics
such as chunk sizes and indexes. Provider errors use fixed descriptions.
The launchers prevent common SDK and HTTP logger namespaces from forwarding
records to the root logger. The web launcher disables Uvicorn access logging.
Independent SDK handlers, native libraries, debug tracing, external runners
and crash reporters can still capture sensitive data. Leave verbose SDK
logging and traceback capture with local variables disabled. The application
cannot remove data from existing logs.

### Deployment boundary

Run one worker for one trusted user on loopback. The server can start the
host microphone without a browser permission prompt. All local clients share
history, configuration, recording control and WebSocket broadcasts. There is
**no authentication**. Origin checks do not protect against local programs,
extensions, compromised same-origin scripts or other users of the machine.
Never expose this server or Vite via LAN, tunnels or public port forwarding.
A shared deployment would require authenticated HTTP and WebSocket access,
per-user authorization and storage isolation, TLS, explicit proxy and origin
configuration, and rate and resource limits.

Use `python server.py` or `python -m server`. Both commands
pin Uvicorn to numeric loopback and disable proxy-header rewriting. API_HOST
accepts 127.0.0.1 (default), localhost (mapped directly to 127.0.0.1), or
::1 (open http://[::1]:8000/). Other values fail web startup. The console
pipeline does not need web settings. Vite dev and preview reject non-loopback
host overrides. The dev proxy targets IPv4 loopback.

The ASGI app checks numeric loopback addresses for both peer and local
socket on every HTTP request and WebSocket handshake. Missing or nonlocal
addresses fail closed, even with local-looking headers. Common direct
Uvicorn host overrides are rejected at import. An external runner may bind
before importing the application, supply its own sockets or rewrite ASGI
addresses. Application code cannot control those listeners. Avoid external
runners, socket activation, proxy forwarding, reload and multiple workers.
Local processes remain trusted and can read history and control capture.

The UI uses same-origin requests. The guard accepts localhost, [::1] or 127.0.0.1
on API_PORT (8000 by default) and the loopback Vite proxy (5173). Preserve
Host when proxying. A supplied Origin must match the HTTP host and port.
WebSockets require that Origin. Cross-site and same-site cross-origin fetch
metadata are denied. All writes require `X-EchoNote: 1`, including non-browser
clients without Origin. No cross-origin preflight is enabled. This marker
is public and is not a credential.

### Provider delays and shutdown

Provider loading and inference run off the event loop. Browser uploads,
file processing, session changes and settings changes share a queue.
Cancelling a request during provider work discards its uncommitted result.
The next operation still waits for the underlying thread to finish. A client
disconnect alone may leave the request running. Check session state before
retrying. A permanently stalled call can block writes and process exit.
There is no safe way to kill an arbitrary provider thread. A forced process
restart can lose pending audio and memory-only history.

For the server microphone, Stop requests capture shutdown and waits up to
15 seconds for the worker to drain. A 503 means the drain is still pending.
Check History and wait for completion. The worker retains session ownership
until it finishes. During server shutdown a separate 15-second drain limit
applies. On timeout the server marks the session interrupted and discards
late speech. These limits cover the microphone join only.

### Browser protocol and upload limits

1. POST JSON to `/api/session/start` with `source` set to `browser` or
   `microphone` and an optional title. Keep the returned id.
2. For browser audio, POST multipart `file`, `session_id` and zero-based
   `chunk_index` to `/api/transcribe/chunk`. Wait for each acknowledgement.
   Silence and fully trimmed chunks count as acknowledged uploads.
   A stale session, duplicate or gap returns 409 before inference.
3. Stop capture, upload the last partial WAV and drain the queue. POST
   `/api/session/stop?session_id=ID&chunk_count=N` with the number of
   acknowledged uploads, including silence. The session's displayed
   chunk_count counts text segments, so it can differ. Server mic stop only
   requires session_id. Use `incomplete=true` to explicitly close a failed
   or abandoned browser capture as an error. Stop from the recording tab.
4. For a separate file, POST multipart `file` and optional `title` to
   `/api/transcribe/file` while idle. Live snapshots and updates use
   `/ws/transcripts`. The UI also polls status and history.

PCM WAV only, mono or stereo, 8-96 kHz, 1-4 bytes per sample. Browser chunks
are capped at 4 MiB and 60 seconds, files at 25 MiB and one hour. Request
limits allow another 64 KiB for multipart overhead. Oversize bodies return
413. Invalid audio returns 400. Provider-specific restrictions may be tighter.
Use a window up to 60 seconds with a step of at least 0.25 seconds.

Normal Stop releases the browser microphone, flushes any partial resampling
bin once and waits for pending uploads. On page exit or React unmount, the
app releases the device and discards unsent audio. It requests an incomplete
stop for the owned browser session using a best-effort keepalive request.
Browsers can suppress unload prompts or skip cleanup entirely. If a session
remains active after reloading, use Live Meeting to end it as incomplete.

Browser capture stops on upload failure or a backlog above 16 chunks. Pending
audio is in memory without durable retries. Closing the tab, a crash or
disconnect can lose pending samples. Server microphone capture continues
after closing the page until stopped. Stop can wait for slow inference.
On browser overload the accepted queue drains. Failed uploads halt later sends.
Stitching is heuristic and can suppress intentional repeats.

### Caption timing

Caption times estimate audio windows. The providers supply text without
word-level alignment. Consecutive cues can overlap even after duplicate
words are removed. Live session elapsed time includes initialization after
session start, provider waits and draining. It is separate from audio time.

- Browser capture uses Web Audio PCM samples, not MediaRecorder timeslices.
  The recorder preserves fractional phase across blocks by weighting each
  PCM sample by its overlap with output bins. This supports upsampling and
  downsampling without empty bins. An incomplete final bin rounds the
  duration up by less than one target sample. This box average is a basic
  resampler, with limited suppression of high frequencies. The start response
  supplies the capture rate, duration and overlap. Start offsets use the
  original zero-based chunk index times the sample step. Browser windows
  and overlaps round to the nearest frame. WAV files and server microphone
  capture truncate each to whole frames before computing the step.
- Silent and fully trimmed windows still advance the index. Window ends use
  actual encoded frame counts, including short tails. WAV cues are capped
  at file duration. External chunk clients must follow the same fixed
  cadence and send a partial window only at the end. Device gaps, pauses
  and irregular external windows cannot be reconstructed from arrival time.
- New JSON records identify `estimated_chunk_windows` and store the source
  `chunk_index`. Older sessions retain their original estimates. SRT and
  WebVTT round to milliseconds with a minimum one-millisecond cue. Missing
  or invalid timing for speech returns HTTP 400 for subtitle exports.
  Use TXT for untimed material.

### Error handling

`MicrophoneAudioSource` and `WavFileAudioSource` translate device/file
errors into `AudioCaptureError`; all `SpeechProvider` implementations catch
SDK/runtime errors and raise `TranscriptionError`. Optional provider SDKs
(`faster-whisper`, `openai`, `sarvamai`) and `pyaudio` are guarded so the
core package and unit tests run even when optional backends are not installed.

## Project Structure

```
speech-to-text-system0.2/
├── config.py                          # Centralized configuration (.env)
├── main.py                            # CLI pipeline entry point
├── server.py                          # FastAPI + WebSocket backend for React UI
├── requirements.txt
├── .env.example
├── examples/
│   └── transcribe_audio_file.py       # Standalone SpeechProvider file example
├── frontend/                          # EchoNote AI React + TypeScript + Vite UI
│   └── src/
│       ├── api/client.ts
│       ├── hooks/useEchoNote.ts
│       ├── utils/wavRecorder.ts       # Browser Web Audio -> 16 kHz WAV chunker
│       └── components/                # Dashboard, Live Meeting, History, Settings, About
├── src/
│   ├── core/                          # interfaces.py, models.py, exceptions.py, logging_config.py
│   ├── audio/                         # microphone_input.py, file_input.py, chunker.py, wav_encoding.py
│   ├── stt/                           # engine.py, stitcher.py, providers/
│   ├── export/                        # exporters.py (txt, md, json, srt, vtt)
│   ├── session/                       # manager.py (live stats & JSON session history)
│   ├── display/                       # console and in-memory transcript displays
│   └── pipeline/                      # transcription_pipeline.py
└── tests/
```

## Setup

Microphone capture depends on PyAudio, which requires the PortAudio
system library on Linux/macOS:

- **Linux (Debian/Ubuntu):** `sudo apt-get install portaudio19-dev`
- **macOS:** `brew install portaudio`
- **Windows:** no extra system package needed.

```bash
python -m venv venv
source venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env          # Configure provider & API keys as needed
```

## Running

### 1. CLI Pipeline
```bash
python main.py
```

### 2. EchoNote web app

Build from the frontend directory with Node 24 and its own lockfile. The
root package is separate and is not needed for this build. Install dependencies
only with permission. A cached installation can use `npm ci --offline --ignore-scripts`.

```bash
cd frontend
npm ci
npm run build
cd ..
python server.py
```

Open http://127.0.0.1:8000/ after building. Restart the server after the first
build so it mounts frontend/dist.
For development run `npm run dev` inside frontend and open
http://127.0.0.1:5173/ with the default backend running. The client uses relative URLs. Do not use a separate static preview origin.

Open Transcribe, select Start Recording and allow microphone access. The
web app uses the device running the browser. Once permission is granted,
other named inputs appear in the microphone list. Upload WAV also works
without microphone permission. The separate Python microphone pipeline
uses the machine running Python and requires PyAudio.

History supports search, deletion, and TXT, Markdown, JSON, SRT and WebVTT
downloads. Provider selection and cloud models are set by the operator at
startup. Settings controls language, Whisper size, chunk timing, and overlap
stitching for the running process. The Whisper size only affects local
Whisper. Web responses and exported transcripts omit provider, active model,
dependency and credential-presence metadata. Internal session files retain
engine metadata. This server is a single-user loopback application.

### 3. Direct file example

```bash
python examples/transcribe_audio_file.py path/to/recording.wav
```

## Testing

Use a clean test environment without credentials. Do not launch the CLI
or file example as tests. They use the selected real provider.

```bash
python -m pytest tests -q
node --test frontend/tests/recorder.test.mjs frontend/tests/loopback.test.mjs
cd frontend
npm run lint
npm run build
cd ..
python -m tests.browser_smoke
```

The last check is optional and requires an existing Node Playwright module
and Chrome. On Windows this test uses Python 3.11+ and a selector event loop
to avoid a socket shutdown issue. The application launcher is unchanged.
It runs a temporary loopback server with a fake provider, disables
server microphone construction, replaces browser capture with synthetic samples,
and writes dashboard and live screenshots to the OS temp directory.
The warning about falling back to memory is intentional. The test simulates
unavailable disk history and checks memory-only export. Success is printed
after Chrome closes, connections drain and Uvicorn exits. Unhandled asyncio
callback errors retain their tracebacks and fail the command. Tests do not
measure speech recognition quality or verify external SDK compatibility.

## Adding a New Provider

1. Create `src/stt/providers/<name>_provider.py` implementing
   `SpeechProvider.transcribe(audio: bytes) -> str`, translating that
   backend's exceptions into `TranscriptionError`.
2. Add its configuration fields to `config.py`.
3. Register it in `create_speech_provider()` (`src/stt/providers/factory.py`).
4. Set `STT_PROVIDER=<name>`.

## License

EchoNote is released under the [MIT License](LICENSE). Third-party models and runtimes retain their own licenses.
