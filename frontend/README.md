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
offers Whisper Small for Quick Transcribe and quantized Whisper Medium
for High Accuracy. The browser downloads weights from Hugging Face on first
use, about 250 MB for Small or 680 MB for Medium. Audio and history stay on the
device.

Run `npm run build:pages` for the Small-only profile in `dist-pages/`.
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

## Hosted transcription build

From this directory, run `npx tsc -b` and `npx vite build --mode groq --outDir dist-groq`.
Deploy the generated site with `serverless/transcribe.mjs` copied into the deployment root as `api/transcribe.mjs`.
Store `GROQ_API_KEY` as a server-only production secret on Vercel. The route accepts the production EchoNote origin.
