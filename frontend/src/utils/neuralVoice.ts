export const neuralLanguages = ['kn','hi','bn','ta','te','ml','mr','gu','pa','or','en'];
export const speakers = ['satvik', 'charvi'] as const;
type Speaker = typeof speakers[number];

let engine: Worker | undefined;
let ready = false;
let serial = 0;
let release: number | undefined;

function dispose() {
  engine?.terminate();
  engine = undefined;
  loading = undefined;
  ready = false;
}

let loading: Promise<Worker> | undefined;
function getEngine(retry = true): Promise<Worker> {
  if (loading) return loading;
  let worker: Worker;
  try { worker = new Worker('/mithi/speech-v4.mjs', {type:'module'}); }
  catch (error) { return Promise.reject(error); }
  engine = worker;
  loading = new Promise<Worker>((resolve, reject) => {
    const timeout = window.setTimeout(failed, 90000);
    function failed() {
      clearTimeout(timeout);
      if (engine === worker) {
        dispose();
        if (retry) {
          resolve(getEngine(false));
          return;
        }
      }
      reject(new Error('Voice initialization failed'));
    }
    worker.onerror = failed;
    worker.onmessage = ({data}) => {
      if (data.type === 'error') failed();
      if (data.type !== 'ready' || engine !== worker) return;
      clearTimeout(timeout);
      worker.onmessage = null;
      worker.onerror = () => { if (engine === worker) dispose(); };
      ready = true;
      resolve(worker);
    };
    worker.postMessage({type:'init', threads:Math.min(4, navigator.hardwareConcurrency || 2),
      base:location.origin + '/mithi/'});
  });
  return loading;
}

export function prepareVoice() {
  if (engine) return;
  void getEngine().catch(() => { /* Retry on explicit play. */ });
  release = window.setTimeout(dispose, 300000);
}

export function neuralPlayer(lang: string, voice: Speaker, chunks: string[], speed: number,
  finish: (message?: string, scheduled?: boolean) => void, status: (message: string) => void) {
  clearTimeout(release);
  const context = new AudioContext();
  const pending = getEngine();
  let worker: Worker | undefined;
  let closed = false;
  let until = 0;
  let index = 0;
  let job = 0;
  let active = 0;
  let complete = false;
  let scheduled = false;
  let expected = 0;
  let received = 0;
  let timeout: number;
  let resumeTimeout: number;
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    clearTimeout(resumeTimeout);
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.postMessage({type:'stop'});
    }
    release = window.setTimeout(dispose, 300000);
    void context.close().catch(() => {});
  }
  function fail(message?: string) {
    if (closed) return;
    stop();
    dispose();
    finish(message ?? (scheduled
      ? 'Playback stopped before the end. Try again or choose another voice.'
      : 'Neural playback failed. Try a basic voice or reload and try again.'), scheduled);
  }
  function watch() {
    clearTimeout(timeout);
    timeout = window.setTimeout(() => fail(), 90000);
  }
  function next() {
    job = ++serial;
    complete = false;
    watch();
    received = expected = 0;
    worker?.postMessage({type:'synth', id:job, text:chunks[index++], lang, voice, opts:{speed}});
  }
  function advance() {
    if (!complete || closed) return;
    if (index < chunks.length) {
      // Generate ahead, bounded so pausing a long document cannot queue it all.
      if (active < 3) next();
    } else if (!active) { stop(); finish(); }
  }
  function receive({data}: MessageEvent) {
    if (closed || data.id !== job) return;
    if (data.type === 'error') return fail();
    if (data.type === 'plan') expected = data.pieces;
    if (data.type === 'chunk') {
      if (data.piece !== received++) return fail();
      watch();
      try {
        const buffer = context.createBuffer(1, data.audio.length, 24000);
        buffer.copyToChannel(data.audio, 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        active++;
        source.onended = () => { active--; advance(); };
        // A short lead on longer passages absorbs synthesis jitter. Keep
        // ordinary one- and two-sentence requests responsive.
        const lead = until === 0 && chunks.length > 2 ? 1.4 : 0.06;
        until = Math.max(until, context.currentTime + lead);
        source.start(until);
        scheduled = true;
        until += buffer.duration;
        status('Playing');
      } catch { fail(); }
    } else if (data.type === 'done') {
      clearTimeout(timeout);
      if (!data.stats?.audio || expected !== received || !received) return fail();
      complete = true;
      advance();
    }
  };
  resumeTimeout = window.setTimeout(() => fail('Audio could not start automatically. Tap Read aloud to try again.'), 10000);
  void context.resume().then(() => clearTimeout(resumeTimeout), () => fail());
  status(ready ? 'Preparing speech…' : 'Loading the voice model…');
  void pending.then(instance => {
    if (closed) return;
    worker = instance;
    worker.onerror = () => fail();
    worker.onmessage = receive;
    status('Preparing speech…');
    next();
  }).catch(() => fail());
  return {stop, pause:()=>void context.suspend().catch(() => fail()), resume:()=>void context.resume().catch(() => fail())};
}
