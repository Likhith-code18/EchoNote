import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserWavRecorder } from '../src/utils/wavRecorder.ts';

async function capture(samples, upload, errors = [], inputRate = 16000, options = {}) {
  const processor = { connect() {}, disconnect() {} };
  const track = { stop() {} };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
  globalThis.AudioContext = class {
    sampleRate = inputRate;
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return processor; }
    async resume() {}
    async close() {}
  };
  const recorder = new BrowserWavRecorder({
    chunkDurationSeconds: 1, overlapSeconds: .5,
    ...options, onChunk: upload, onError: message => errors.push(message),
  });
  await recorder.start();
  for (const length of [samples].flat()) {
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(length) } });
  }
  return recorder;
}

test('stop waits for each upload, including one new trailing sample', async () => {
  const calls = [];
  const gate = Promise.withResolvers();
  const recorder = await capture(24001, async (blob, index) => {
    calls.push([index, blob.size]);
    if (!index) await gate.promise;
  });
  const done = recorder.stop().then(() => calls.push('finished'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[0, 32044]]);
  gate.resolve();
  await done;
  assert.deepEqual(calls, [[0, 32044], [1, 32044], [2, 16046], 'finished']);
});

test('exact boundary avoids overlap-only duplicate and short clips flush', async () => {
  for (const samples of [1, 16000]) {
    const sizes = [];
    const recorder = await capture(samples, async blob => sizes.push(blob.size));
    await recorder.stop();
    await recorder.stop();
    assert.deepEqual(sizes, [44 + samples * 2]);
  }
});

test('failed upload reports incomplete capture and prevents gaps', async () => {
  const errors = [], calls = [];
  const recorder = await capture(32000, async (_, index) => {
    calls.push(index);
    throw new Error('provider failed');
  }, errors);
  await recorder.stop();
  assert.match(errors[0], /provider failed.*incomplete/);
  assert.deepEqual(calls, [0]);
  assert.ok(recorder.error);
});


test('overload reports once and drains all sixteen accepted chunks', async () => {
  const errors = [], calls = [];
  const recorder = await capture(16000 + 16 * 8000, async (_, index) => calls.push(index), errors);
  await recorder.stop();
  assert.deepEqual(calls, Array.from({length:16}, (_, i) => i));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fell behind.*incomplete/);
});

test('a final sample waits for capacity when the queue is full', async () => {
  const gate = Promise.withResolvers();
  const errors = [], calls = [];
  const recorder = await capture(16000 + 15 * 8000 + 1, async (wav, index) => {
    calls.push([index, wav.size]);
    if (!index) await gate.promise;
  }, errors);
  const done = recorder.stop();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  gate.resolve();
  await done;
  assert.deepEqual(errors, []);
  assert.equal(calls.length, 17);
  assert.deepEqual(calls.at(-1), [16, 16046]);
});


for (const rate of [44100, 48000]) {
  test(`Web Audio ${rate} Hz callback boundaries do not shift the final window`, async () => {
    const frames = [];
    const samples = rate * 1.5;
    const blocks = Array(Math.floor(samples / 4096)).fill(4096);
    blocks.push(samples % 4096);
    const recorder = await capture(blocks, async blob => {
      const header = new DataView(await blob.arrayBuffer());
      assert.equal(header.getUint32(24, true), 16000);
      frames.push(header.getUint32(40, true) / 2);
    }, [], rate);
    await recorder.stop();
    assert.deepEqual(frames, [16000, 16000]);
  });
}


// Compare every encoded value with an independent integration over absolute
// input/output sample intervals. Block boundaries do not enter this reference.
for (const [rate, target] of [[44100, 16000], [48000, 16000], [16000, 44100]]) {
  test(`120 seconds plus one frame, ${rate} to ${target} Hz, partition invariant`, async () => {
    const length = rate * 120 + 1;
    const input = Float32Array.from({length}, (_, i) => ((i * 37) % 127 + 1) / 128);
    const expected = new Int16Array(Math.ceil(length * target / rate));
    for (let j = 0; j < expected.length; j++) {
      const left = j * rate;
      const right = Math.min(left + rate, length * target);
      let sum = 0;
      for (let i = Math.floor(left / target); i * target < right; i++) {
        const span = Math.min(right, (i + 1) * target) - Math.max(left, i * target);
        sum += input[i] * span;
      }
      expected[j] = sum / (right - left) * 32767;
    }

    for (const sizes of [[4096], [1, 127, 4095, 128, 8191]]) {
      function* blocks() {
        let pos = 0, i = 0;
        while (pos < length) {
          const block = input.subarray(pos, pos + sizes[i++ % sizes.length]);
          yield block;
          pos += block.length;
        }
      }
      let offset = 0;
      const errors = [];
      const recorder = await capture(Array.from(blocks()), async blob => {
        const buffer = await blob.arrayBuffer();
        const pcm = new Int16Array(buffer, 44);
        assert.equal(new DataView(buffer).getUint32(24, true), target);
        assert.equal(Buffer.compare(Buffer.from(buffer, 44),
          Buffer.from(expected.buffer, offset * 2, pcm.byteLength)), 0);
        assert.ok(pcm.every(value => value > 0));
        offset += pcm.length;
      }, errors, rate, {targetSampleRate:target, chunkDurationSeconds:20, overlapSeconds:0});
      await Promise.all([recorder.stop(), recorder.stop()]);
      assert.deepEqual(errors, []);
      assert.equal(offset, expected.length);
      assert.ok(Math.abs(offset / target - length / rate) < 1 / target);
      assert.equal(recorder.count, 7);
    }
  });
}

test('fractional final bin survives stop exactly once after retained overlap', async () => {
  const chunks = [];
  const recorder = await capture([new Float32Array(44100).fill(.25), Float32Array.of(.5)],
    async wav => chunks.push(new Int16Array(await wav.arrayBuffer(), 44)), [], 44100);
  await Promise.all([recorder.stop(), recorder.stop()]);
  assert.deepEqual(chunks.map(chunk => chunk.length), [16000, 8001]);
  assert.equal(chunks[1].at(-1), 16383);
});

for (const stage of ['permission', 'resume', 'active']) {
  test(`teardown during ${stage} releases resources and prevents late uploads`, async () => {
    const counts = {track:0, close:0, source:0, processor:0, uploads:0};
    const gate = Promise.withResolvers();
    const track = {stop(){ counts.track++; }};
    const stream = {getTracks: () => [track]};
    const node = {connect(){}, disconnect(){ counts.processor++; }};
    Object.defineProperty(navigator, 'mediaDevices', { configurable:true, value:{
      getUserMedia: async () => stage === 'permission' ? gate.promise : stream,
    }});
    globalThis.AudioContext = class {
      sampleRate = 44100;
      resume(){ return stage === 'resume' ? gate.promise : Promise.resolve(); }
      async close(){ counts.close++; }
      createMediaStreamSource(){ return {connect(){}, disconnect(){ counts.source++; }}; }
      createScriptProcessor(){ return node; }
    };
    const recorder = new BrowserWavRecorder({onChunk: async () => counts.uploads++, onError:assert.fail});
    const starting = recorder.start();
    await new Promise(resolve => setImmediate(resolve));
    const process = node.onaudioprocess;
    process?.({inputBuffer:{getChannelData:() => Float32Array.of(.25)}});
    recorder.discard();
    recorder.discard();
    gate.resolve(stream);
    await starting;
    await recorder.stop();
    process?.({inputBuffer:{getChannelData:() => new Float32Array(200000)}});
    assert.equal(counts.track, 1);
    assert.equal(counts.close, stage === 'permission' ? 0 : 1);
    assert.equal(counts.source, stage === 'active' ? 1 : 0);
    assert.equal(counts.processor, counts.source);
    assert.equal(counts.uploads, 0);
    assert.ok(!node.onaudioprocess);
    assert.ok(!track.onended);
  });
}
