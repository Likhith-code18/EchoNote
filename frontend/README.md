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

## Study and meeting tools

Open a completed transcript in **Transcribe** or **History**, then select **Transcript tools**.

- **Study Mode** creates a summary, revision notes, flip cards and multiple-choice questions with explanations and scoring. When the AI is unavailable, Study Mode offers fill-in-the-blank exercises from the original transcript. **Mind map** generates its own topic branches.
- **Translation** creates translated notes rather than a verbatim translation. Choose a notes language before generating. **Meeting assistant** extracts decisions, action items, owners and due dates. Blank fields mean the information was not returned.
- **Download PDF** exports the current notes or meeting report as a paginated image-based PDF, which preserves browser-shaped Indic text. The text is not searchable. Study results and quiz progress are stored in the current browser when local storage is available.
- **Chapters** groups transcript segments using changes in vocabulary, transition phrases and elapsed time. Select a chapter to jump to its text. **Ask AI → Proof Mode** shows exact matching quotations returned for an answer. Matching text does not guarantee the interpretation is correct. Times are approximate segment starts, not word-level timestamps or links into stored audio.
- New recordings use a local pitch-based speaker estimate per segment. Speaker numbers are anonymous, session-specific guesses. Similar voices, rapid turn-taking, noise and overlap can cause mistakes. Use the menu on each segment to correct it. Corrections stay in the current browser. Older transcripts can be labeled manually.
- **Ask by voice** uses the mic inside Ask AI when not recording a session. Stop to transcribe your question, or cancel to discard the recording. Capture stops after 25 seconds. Review or edit the text before sending it to Ask AI. You can replay answers with Read aloud.
- **Install EchoNote** in the header opens the browser install prompt or device instructions. After a successful online visit, the app shell and this browser's saved History can work offline. Transcription, questions and generated materials require connectivity and available service quota.

The study, translation and meeting buttons share the Ask AI service. Transcripts are sent on generation. Review output against the original. Long recordings use excerpts and requests over 120,000 bytes are rejected.


### Run the public feature set locally

Use the frontend directory, Node 24 and Python 3.10+. Set GROQ_API_KEY in the ignored project-root .env file. Never use a VITE_ prefix for secrets. With locked dependencies installed, run:

```sh
npx tsc -b
npx vite build --mode groq --outDir dist-studio
python scripts/prepare-voices.py dist-studio
node --env-file=../.env scripts/local-studio.mjs dist-studio
```

Open http://127.0.0.1:4187/. The loopback server exposes only the built client and the two hosted-mode handlers. Use the last command to restart after a previous build. This configuration still uses Groq for audio and AI. The separate Python API workflow remains available. Run frontend checks with `node --test tests/*.test.mjs`.

## Hosted transcription build

From this directory, run `npx tsc -b` and `npx vite build --mode groq --outDir dist-groq`.
Deploy the generated site with `serverless/transcribe.mjs` copied into the deployment root as `api/transcribe.mjs`.
Store `GROQ_API_KEY` as a server-only production secret on Vercel. The route accepts the production EchoNote origin.

### On-device voices

After building, run `python scripts/prepare-voices.py dist-groq` from this directory with Python 3.10+ in a fresh build. For development, target `public` instead. Serve the generated mithi directory including its license and attribution files. Keep .gz model files as raw gzip payloads. The worker decompresses them itself. The runtime fetches Pyodide 0.26.4 and ONNX Runtime Web 1.20.1 from jsDelivr. See vercel-voices.json for the live header configuration. The extra script permissions apply only to the model worker modules.

The assets come from [Oomni's Apache-licensed demo](https://huggingface.co/spaces/Oomni/mithi-tiny-demo) and [model](https://huggingface.co/Oomni/mithi-tiny). See mithi/README.md, CREDITS.md, LICENSE and vendor licenses in the generated directory. The eSpeak component is GPL-3.0, with [source here](https://github.com/echogarden-project/espeak-ng-emscripten). EchoNote's MIT license covers its own code.

The preparation script builds a single graphs-v1.bin and a modified speech-v4.mjs from pinned upstream inputs. Deploy them together and use vercel-voices.json as the deployment root vercel.json. Change the versioned filenames when changing the contents, since clients can cache them for a week. Audio buffers and input text are not stored in the model cache.
For Ask AI and Learning Studio, keep `serverless/ask.mjs` and
`serverless/learning.mjs` together in the deployment source and create
`api/ask.mjs` with `export { default } from '../serverless/ask.mjs';`.
The Ask route uses the same server-only `GROQ_API_KEY` as transcription. Both handlers restrict the browser origin to the production domain. The per-instance question limit is best effort. Provider quotas still apply.

## Learning Studio

The hosted-mode build and the local Studio build use the same learning endpoint.
Open Learning Studio after transcribing a file or import a PDF, PPTX, DOCX,
text file, or supported image. For scans, select English, Kannada, Hindi, or
Bengali before importing. Review extracted text before relying on it.

Choose sources, then use Second Brain, Viva, Teach Me Back, Exam Prep, or
Personal Tutor. Answers show matching excerpts. A matching excerpt is evidence
of what the source says and does not independently verify the source or the
model's interpretation. EchoNote can withhold unsupported sections.

Documents, bookmarks and the revision queue are stored in this browser. When
requesting AI help, EchoNote sends selected text excerpts and your question to the
existing provider. Enable original audio retention before starting a new
recording or upload if you want to replay timestamped evidence. Turning off
retention prevents future saves. Delete the transcript to remove its saved audio.

In Transcribe, Live Classroom can translate finalized speech in batches. Its
Doubt Bookmark saves a timestamp so Learning Studio can review the preceding
45 seconds once the recording finishes. Translation, transcription and study
generation share the configured provider's free quotas. OCR downloads its
recognition assets on first use.
