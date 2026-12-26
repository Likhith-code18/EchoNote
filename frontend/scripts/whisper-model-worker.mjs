import { env, pipeline } from './transformers.min.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('./', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

const checkpoints = new Map([
  ['small', {
    name: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    dtype: 'q8',
  }],
  ['large-v3-turbo', {
    name: 'onnx-community/whisper-large-v3-turbo',
    revision: '360ebcde2559d60bb474678be3c1de9ef347d01a',
    dtype: 'q4',
  }],
]);
let recognizer;

self.onmessage = async ({ data: { id, samples, language, model } }) => {
  try {
    const checkpoint = checkpoints.get(model);
    if (!checkpoint) throw new Error('Unsupported Whisper model');
    recognizer ??= pipeline('automatic-speech-recognition', checkpoint.name, {
      revision: checkpoint.revision,
      device: 'wasm',
      dtype: checkpoint.dtype,
    });
    const recognize = await recognizer;
    const result = await recognize(samples, {
      ...(language ? { language } : {}),
      task: 'transcribe',
    });
    self.postMessage({ id, text: result.text.trim() });
  } catch (error) {
    console.error('Whisper could not load or transcribe', error);
    recognizer = undefined;
    self.postMessage({
      id,
      error: 'Whisper could not finish. Check your connection and try a short clip in a desktop browser.',
    });
  }
};
