export const indianVoices: Record<string, string> = {
  kn: 'Kannada', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam',
  mr: 'Marathi', bn: 'Bengali', gu: 'Gujarati', pa: 'Punjabi', or: 'Odia',
  as: 'Assamese', kok: 'Konkani', ne: 'Nepali', sd: 'Sindhi', ur: 'Urdu',
};

// Run the standalone eSpeak NG CLI off the UI thread. Only immutable assets
// are requested from the CDN. Text goes to the worker via structured clone.
const base = 'https://cdn.jsdelivr.net/npm/espeak-ng@1.0.2/dist/espeak-ng.';
const driver = `
let wasmBinary;
self.onmessage = async ({data}) => {
  try {
    wasmBinary ??= data.wasm;
    const cli = await ESpeakNG({
      wasmBinary, locateFile: name => name,
      arguments: ['-v', data.lang, '-s', String(data.speed), '-w', 'speech.wav', '--', data.text]
    });
    const wav = cli.FS.readFile('speech.wav');
    self.postMessage(wav.buffer, [wav.buffer]);
  } catch {
    self.postMessage(null);
  }
};`;

// Reuse verified bytes even when the browser skips its HTTP cache.
const loaded = new Map<string, ArrayBuffer>();
async function asset(ext: string, hash: string, signal: AbortSignal) {
  const cached = loaded.get(ext);
  if (cached) return cached;
  const result = await fetch(base + ext, {
    signal, integrity: 'sha384-' + hash, credentials: 'omit', cache: 'force-cache',
  });
  if (!result.ok) throw new Error('Voice unavailable');
  const bytes = await result.arrayBuffer();
  loaded.set(ext, bytes);
  return bytes;
}

export function playIndianVoice(lang: string, chunks: string[], rate: number,
  finish: (error?: string) => void) {
  const context = new AudioContext();
  const abort = new AbortController();
  let worker: Worker | undefined;
  let url = '';
  let index = 0;
  let resumeTimeout: number;
  let synthesisTimeout: number;
  const stop = () => {
    if (abort.signal.aborted) return;
    abort.abort();
    clearTimeout(resumeTimeout);
    clearTimeout(synthesisTimeout);
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    void context.close().catch(() => {});
  };
  const done = (error?: string) => {
    if (abort.signal.aborted) return;
    stop();
    finish(error);
  };
  const fail = () => done('Could not play the built-in voice. Check your connection and try again.');

  async function load() {
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]);
    const [script, wasm] = await Promise.all([
      asset('js', 'dM5tEwze4p7FNEsUVKxU/jbgYfSOJzQbULFy0DNJ/ZgJzHalEmJ1AoM1gN3RVmC+', signal),
      asset('wasm', 'ePbpwItK5posIt54NMzMt7Hs6NLAssDoGLIPKibBi3nJrlwJTzJgXHQkwQQcfT9k', signal),
      context.resume().then(() => clearTimeout(resumeTimeout)),
    ]);
    if (abort.signal.aborted) return;
    url = URL.createObjectURL(new Blob([script, driver], { type: 'text/javascript' }));
    worker = new Worker(url, { type: 'module' });
    worker.onerror = fail;
    const next = () => {
      if (abort.signal.aborted) return;
      if (index === chunks.length) return done();
      const first = index === 0;
      synthesisTimeout = window.setTimeout(fail, 30000);
      worker?.postMessage({
        lang, speed: Math.round(165 * rate), text: chunks[index++],
        wasm: first ? wasm : undefined,
      });
    };
    worker.onmessage = async ({ data }) => {
      clearTimeout(synthesisTimeout);
      try {
        const audio = await context.decodeAudioData(data);
        if (abort.signal.aborted) return;
        const source = context.createBufferSource();
        source.buffer = audio;
        source.connect(context.destination);
        source.onended = next;
        source.start();
      } catch { fail(); }
    };
    next();
  }
  resumeTimeout = window.setTimeout(() => done('Audio could not start automatically. Tap Read aloud to try again.'), 10000);
  void load().catch(fail);
  return {
    stop,
    pause: () => void context.suspend().catch(fail),
    resume: () => void context.resume().catch(fail),
  };
}
