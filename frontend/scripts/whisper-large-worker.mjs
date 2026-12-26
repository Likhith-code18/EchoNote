import { env, pipeline } from './transformers.min.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('./', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

const checkpoint = 'onnx-community/whisper-large-v3-ONNX';
const revision = '3b6257ad5e67aa523c7c07f4fea04d445eecc4a6';
let model;

self.onmessage = async ({ data: { id, samples, language } }) => {
  try {
    model ??= pipeline('automatic-speech-recognition', checkpoint, {
      revision,
      device: 'wasm',
      dtype: 'q4',
    });
    const recognize = await model;
    const result = await recognize(samples, {
      ...(language ? { language } : {}),
      task: 'transcribe',
    });
    self.postMessage({ id, text: result.text.trim() });
  } catch (error) {
    console.error('Whisper Large V3 could not load or transcribe', error);
    model = undefined;
    self.postMessage({
      id,
      error: 'Whisper Large V3 could not finish. Check your connection and try a short clip in a desktop browser.',
    });
  }
};
