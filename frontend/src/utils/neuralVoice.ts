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
  ready = false;
}

// Keep the initialized model briefly for quick voice comparisons. Only one
// playback panel is mounted at a time. Ignore late chunks from stopped jobs.
export function neuralPlayer(lang: string, voice: Speaker, chunks: string[], speed: number,
  finish: (message?: string) => void, status: (message: string) => void) {
  clearTimeout(release);
  const worker = engine ??= new Worker('/mithi/worker.mjs', {type:'module'});
  const context = new AudioContext();
  let closed = false;
  let until = 0;
  let index = 0;
  let job = 0;
  let active = 0;
  let complete = false;
  let timeout: number;
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    worker.onmessage = null;
    worker.onerror = null;
    if (ready) {
      worker.postMessage({type:'stop'});
      release = window.setTimeout(dispose, 90000);
    } else dispose();
    void context.close();
  }
  function fail() {
    if (closed) return;
    ready = false;
    stop();
    finish('Neural playback failed. Try a basic voice or reload and try again.');
  }
  function watch() {
    clearTimeout(timeout);
    timeout = window.setTimeout(fail, 90000);
  }
  function next() {
    job = ++serial;
    complete = false;
    watch();
    worker.postMessage({type:'synth', id:job, text:chunks[index++], lang, voice, opts:{speed}});
  }
  function advance() {
    if (!complete || active || closed) return;
    if (index < chunks.length) next();
    else { stop(); finish(); }
  }
  worker.onerror = fail;
  worker.onmessage = ({data}) => {
    if (closed || (data.id != null && data.id !== job)) return;
    if (data.type === 'error') return fail();
    if (data.type === 'ready') {
      ready = true;
      status('Preparing speech…');
      next();
    } else if (data.type === 'chunk') {
      watch();
      try {
        const buffer = context.createBuffer(1, data.audio.length, 24000);
        buffer.copyToChannel(data.audio, 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        active++;
        source.onended = () => { active--; advance(); };
        until = Math.max(until, context.currentTime);
        source.start(until);
        until += buffer.duration;
        status('Playing');
      } catch { fail(); }
    } else if (data.type === 'done') {
      clearTimeout(timeout);
      if (!data.stats?.audio) return fail();
      complete = true;
      advance();
    }
  };
  void context.resume().catch(fail);
  status(ready ? 'Preparing speech…' : 'Loading the voice model…');
  if (ready) next();
  else {
    watch();
    worker.postMessage({type:'init', threads:2, base:location.origin + '/mithi/'});
  }
  return {stop, pause:()=>void context.suspend().catch(fail), resume:()=>void context.resume().catch(fail)};
}
