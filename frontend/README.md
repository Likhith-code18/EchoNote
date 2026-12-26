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

### On-device voices

After building, run `python scripts/prepare-voices.py dist-groq` from this directory with Python 3.10+ in a fresh build. For development, target `public` instead. Serve the generated mithi directory including its license and attribution files. Keep .gz model files as raw gzip payloads. The worker decompresses them itself. The runtime fetches Pyodide 0.26.4 and ONNX Runtime Web 1.20.1 from jsDelivr. See vercel-voices.json for the live header configuration. The extra script permissions apply only to the model worker modules.

The assets come from [Oomni's Apache-licensed demo](https://huggingface.co/spaces/Oomni/mithi-tiny-demo) and [model](https://huggingface.co/Oomni/mithi-tiny). See mithi/README.md, CREDITS.md, LICENSE and vendor licenses in the generated directory. The eSpeak component is GPL-3.0, with [source here](https://github.com/echogarden-project/espeak-ng-emscripten). EchoNote's MIT license covers its own code.

The preparation script builds a single graphs-v1.bin and a modified speech-v4.mjs from pinned upstream inputs. Deploy them together and use vercel-voices.json as the deployment root vercel.json. Change the versioned filenames when changing the contents, since clients can cache them for a week. Audio buffers and input text are not stored in the model cache.
For Ask AI, also deploy serverless/ask.mjs as api/ask.mjs. It shares the server-only GROQ_API_KEY. Both handlers restrict the browser origin to the production domain. The per-instance question limit is best effort. Provider quotas still apply.
