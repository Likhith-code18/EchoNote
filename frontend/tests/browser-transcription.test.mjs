import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Vite normally replaces the build mode and resolves the extensionless TS imports.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('../') && !(/\.[a-z0-9]+$/i).test(specifier) && context.parentURL?.includes('/src/')) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.includes('/browserMode.ts?')) {
      const mode = new URL(url).searchParams.get('mode');
      const source = readFileSync(new URL(url), 'utf8')
        .replaceAll('import.meta.env.MODE', JSON.stringify(mode));
      return { format: 'module-typescript', source, shortCircuit: true };
    }
    return next(url, context);
  },
});

let instance = 0;
async function loadBrowser(mode, settings = {}) {
  const storage = new Map([['echonote-browser-settings', JSON.stringify(settings)]]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  globalThis.window = new EventTarget();
  globalThis.window.setTimeout = setTimeout;
  globalThis.OfflineAudioContext = class {
    async decodeAudioData() {
      const data = Float32Array.from({ length: 16000 }, (_, i) => Math.cos(i * Math.PI * 240 / 16000));
      return { length: data.length, numberOfChannels: 1, getChannelData: () => data };
    }
  };
  return (await import('../src/api/browserMode.ts?mode=' + mode + '&test=' + instance++)).localApi;
}

test('on-device transcription preserves the audio used to timestamp and label recognized speech', async () => {
  const api = await loadBrowser('pages');
  globalThis.Worker = class extends EventTarget {
    postMessage(message, transfers) {
      const packet = structuredClone(message, { transfer: transfers });
      assert.equal(packet.samples.length, 16000);
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { id: packet.id, text: 'One full sentence.' } })));
    }
    terminate() {}
  };
  const session = api.start('Synthetic recording');
  await api.chunk(session.id, new Blob(['test']), 0);
  const saved = api.stop(session.id, 1, false);
  assert.equal(saved.transcript, 'One full sentence.');
  assert.equal(saved.segments[0].start_seconds, 0);
  assert.equal(saved.segments[0].end_seconds, 1);
  assert.equal(saved.segments[0].speaker, 1);
});

test('ending an incomplete recording leaves its saved transcript stable when a request returns later', async t => {
  const api = await loadBrowser('groq');
  const providerStarted = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async () => {
    providerStarted.resolve();
    return response.promise;
  });
  const session = api.start('Synthetic recording');
  const pending = assert.rejects(api.chunk(session.id, new Blob(['test']), 0), /Recording closed/);
  await providerStarted.promise;
  await assert.rejects(api.chunk(session.id, new Blob(['duplicate']), 0), /Recording session changed/);
  assert.throws(() => api.stop(session.id, 0, false), /Recording session changed/);
  const saved = api.stop(session.id, 0, true);
  response.resolve(Response.json({ text: 'Late transcript', language: 'en' }));
  await pending;
  assert.equal(saved.status, 'error');
  assert.equal(saved.transcript, '');
  assert.equal(saved.detected_language, undefined);
  assert.equal(api.sessions()[0].transcript, '');
});

test('invalid saved capture timing is replaced without losing valid language and model choices', async () => {
  const api = await loadBrowser('pages-large', {
    audio_chunk_duration_seconds: 3,
    audio_chunk_overlap_seconds: 3,
    audio_sample_rate_hz: 44100,
    local_whisper_model_size: 'medium',
    stt_language: 'bn',
  });
  const config = api.status().config;
  assert.equal(config.audio_chunk_duration_seconds, 8);
  assert.equal(config.audio_chunk_overlap_seconds, 1);
  assert.equal(config.audio_sample_rate_hz, 16000);
  assert.equal(config.local_whisper_model_size, 'medium');
  assert.equal(config.stt_language, 'bn');
  assert.throws(() => api.update({ audio_chunk_overlap_seconds: Number.NaN }), /window/);
});

test('a transcript retained in memory can still be deleted when browser storage is blocked', async t => {
  const api = await loadBrowser('pages');
  const blocked = () => { throw new Error('Browser storage is blocked.'); };
  t.mock.method(globalThis.localStorage, 'setItem', blocked);
  t.mock.method(globalThis.localStorage, 'removeItem', blocked);
  const session = api.start('Temporary recording');
  api.stop(session.id, 0, false);
  assert.ok(api.sessions()[0].volatile);
  assert.doesNotThrow(() => api.delete(session.id));
  assert.deepEqual(api.sessions(), []);
});
