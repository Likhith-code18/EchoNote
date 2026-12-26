import { env, pipeline } from './transformers.min.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('./', import.meta.url).href;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, self.navigator.hardwareConcurrency || 1)
  : 1;

const checkpoints = new Map([
  ['small', {
    name: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    dtype: 'q8',
  }],
  ['medium', {
    name: 'Xenova/whisper-medium',
    revision: '8c5b90880ab9f79487ab33613413431bf661d595',
    dtype: 'q4',
  }],
]);
let recognizer;

self.onmessage = async ({ data: { id, samples, language, model } }) => {
  try {
    const checkpoint = checkpoints.get(model);
    if (!checkpoint) throw new Error('Unsupported Whisper model');
    let announcedDownload = false;
    recognizer ??= pipeline('automatic-speech-recognition', checkpoint.name, {
      revision: checkpoint.revision,
      device: 'wasm',
      dtype: checkpoint.dtype,
      progress_callback: progress => {
        if (!announcedDownload && progress.status === 'progress' && progress.file?.endsWith('.onnx')) {
          announcedDownload = true;
          self.postMessage({ id, downloading: true });
        }
      },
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
