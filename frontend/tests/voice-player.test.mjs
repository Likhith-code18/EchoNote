import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neuralPlayer } from '../src/utils/neuralVoice.ts';

test('reports whether speech was already scheduled and releases audio after failures', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  for (const key of ['window','location','Worker','AudioContext']) {
    t.after(() => {
      const original = originals[key];
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  globalThis.window = {setTimeout};
  globalThis.location = {origin:'https://echonote.example'};
  let mode = 'before';
  let contextsClosed = 0;
  let workersStopped = 0;
  globalThis.Worker = class {
    terminate() {}
    postMessage(data) {
      if (data.type === 'stop') workersStopped++;
      if (data.type === 'init') {
        queueMicrotask(() => this.onmessage?.({data:{type:'ready'}}));
      }
      if (data.type !== 'synth') return;
      if (mode === 'silent') return;
      if (mode === 'after') {
        this.onmessage?.({data:{id:data.id,type:'plan',pieces:1}});
        this.onmessage?.({data:{id:data.id,type:'chunk',piece:0,audio:new Float32Array(128)}});
      }
      this.onmessage?.({data:{id:data.id,type:'error'}});
    }
  };
  globalThis.AudioContext = class {
    currentTime = 0;
    resume() { return mode === 'silent' ? new Promise(() => {}) : Promise.resolve(); }
    createBuffer() { return {duration:.1, copyToChannel(){}}; }
    createBufferSource() { return {connect(){},start(){}}; }
    close() { contextsClosed++; return Promise.resolve(); }
  };
  const play = () => new Promise(resolve =>
    neuralPlayer('hi','satvik',['नमस्ते'],1,(message,scheduled)=>resolve({message,scheduled}),()=>{}));

  assert.deepEqual(await play(),{message:'Neural playback failed. Try a basic voice or reload and try again.',scheduled:false});
  mode = 'after';
  assert.deepEqual(await play(),{message:'Playback stopped before the end. Try again or choose another voice.',scheduled:true});
  mode = 'silent';
  const blocked = play();
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(10000);
  assert.match((await blocked).message,/could not start automatically/);
  assert.equal(contextsClosed,3);
  assert.ok(workersStopped>=2);
});
