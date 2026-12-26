import { env, pipeline } from './transformers.min.js';
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL('./', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = env.localModelPath;
env.backends.onnx.wasm.numThreads = 1;

const fetchAsset = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.endsWith('/decoder_model_merged_quantized.onnx')) return fetchAsset(input, init);
  const slices = await Promise.all([0, 1].map(async i => {
    const response = await fetchAsset(url + '.' + i, init);
    if (!response.ok) throw new Error('Missing model asset');
    return response.blob();
  }));
  return new Response(new Blob(slices));
};

let model;
self.onmessage = async ({ data: { id, samples, language } }) => {
  try {
    model ??= pipeline('automatic-speech-recognition', 'whisper', { device: 'wasm', dtype: 'q8' });
    const recognize = await model;
    const result = await recognize(samples, {
      ...(language ? { language } : {}),
      task: 'transcribe',
    });
    self.postMessage({ id, text: result.text.trim() });
  } catch (error) {
    console.error('Speech engine error', error);
    model = undefined;
    self.postMessage({ id, error: 'Speech recognition could not load or process this audio. Reload and try again.' });
  }
};
