# EchoNote web client

Use Node 24 and the lockfile in this directory. With dependencies available,
run `npm run dev` alongside `python server.py` from the repository root.
Open http://127.0.0.1:5173/ for development. Vite proxies both API and
WebSocket traffic with the original host. The browser uses relative API paths.

Run `npm run build` before starting the single-origin production bundle
at http://127.0.0.1:8000/. Use `npm run lint` and
`node --test tests/recorder.test.mjs tests/loopback.test.mjs` for frontend checks.

## Static browser builds

With Node 24 and dependencies installed using `npm ci`, run
`npm run build:pages:large` to produce `dist-pages-large/`. This profile
bundles Whisper Tiny for Quick Transcribe and also offers High Accuracy with
quantized Whisper Large V3. High Accuracy loads about 1.2 GB of weights from
Hugging Face and benefits from a desktop browser with sufficient memory.
Try sample transcribes the included synthetic English WAV in the selected mode. The static host serves the app and
runtime. Audio is processed on the device, and browser history stays local.

Run `npm run build:pages` for the smaller Tiny profile in `dist-pages/`.
Both builds contain the host-specific response headers. Serve the generated
directory at the root of an HTTPS site for browser microphone access.

Transcribe opens a new workspace and shows an active recording when one is running.
Open saved transcripts from the sidebar or History. The language selector updates
the running server for future recordings and uploads.

The sphere, waves, snow and pointer trail are decorative. The pause button
beside the connection status controls ambient motion. Reduced motion keeps
the sphere static and disables snowfall, pointer trails and entrance effects.
The browser input meter uses live samples only during recording.
Stop in the capture tab and wait for uploads
before leaving. Reload and unmount release browser audio resources and
request an incomplete stop. Unsent samples can be lost. See the [project guide](../README.md) for permissions,
limits, retention, synthetic integration checks and deployment boundaries.
