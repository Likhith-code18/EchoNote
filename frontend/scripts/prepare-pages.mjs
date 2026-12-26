import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep large downloads outside the app source and the upload archive until build time.
const root = fileURLToPath(new URL('../', import.meta.url));
const cache = join(root, 'node_modules/.cache/echo-pages');
const large = process.argv.includes('--large-v3');
const distribution = join(root, large ? 'dist-pages-large' : 'dist-pages');
const output = join(distribution, 'engine');
const runtime = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/';
const model = 'https://huggingface.co/onnx-community/whisper-tiny/resolve/ff4177021cc41f7db950912b73ea4fdf7d01d8e7/';
await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });
await mkdir(join(output, 'whisper/onnx'), { recursive: true });

async function getAsset(origin, path, checksum) {
  const cacheKey = createHash('sha256').update(origin + path).digest('hex').slice(0, 16);
  const cached = join(cache, cacheKey + '_' + path.replaceAll('/', '_'));
  let bytes = await readFile(cached).catch(() => null);
  if (!bytes) {
    const result = await fetch(origin + path, { signal: AbortSignal.timeout(150000) });
    if (!result.ok) throw new Error('Download failed for ' + path + ' (' + result.status + ')');
    bytes = Buffer.from(await result.arrayBuffer());
  }
  if (checksum && createHash('sha256').update(bytes).digest('base64') !== checksum) {
    throw new Error('Checksum failed for ' + path);
  }
  if (path.endsWith('.json')) JSON.parse(bytes.toString());
  if (path.endsWith('.onnx') && bytes.length < 1000000) throw new Error('Invalid ' + path);
  await writeFile(cached, bytes);
  console.log(path, bytes.length);
  return bytes;
}

for (const [filename, hash] of Object.entries({
  'transformers.min.js': 'qlACtw54l5jaJj9fmcYr0+j80MEZJYpJPEDBgGSDZfo=',
  'ort-wasm-simd-threaded.jsep.mjs': 'CPuG7EM8eL+wMsXYSmi46OWo2BJo+jniQxQXmldnpbk=',
  'ort-wasm-simd-threaded.jsep.wasm': 'xGZV6KlK/EUzjUyyuEBHX4jlAS1SRQmRblBQecAL+jk=',
})) {
  const bytes = await getAsset(runtime, 'dist/' + filename, hash);
  await writeFile(join(output, filename), bytes);
}

for (const filename of ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx']) {
  const bytes = await getAsset(model, filename);
  const target = join(output, 'whisper', filename);
  if (filename.includes('decoder_model')) {
    // Cloudflare Pages caps individual files at 25 MiB.
    const middle = Math.ceil(bytes.length / 2);
    await writeFile(target + '.0', bytes.subarray(0, middle));
    await writeFile(target + '.1', bytes.subarray(middle));
  } else await writeFile(target, bytes);
}
await copyFile(join(root, 'scripts/whisper-worker.mjs'), join(output, 'whisper-worker.mjs'));
if (large) {
  await copyFile(join(root, 'scripts/whisper-large-worker.mjs'), join(output, 'whisper-large-worker.mjs'));
}
let headers = await readFile(join(root, 'pages-headers'), 'utf8');
if (large) {
  headers = headers.replace(
    "connect-src 'self';",
    "connect-src 'self' https://huggingface.co https://*.cdn.hf.co https://*.hf.co https://*.huggingface.co;",
  );
}
await writeFile(join(distribution, '_headers'), headers);
// Generate both hosts' rules from the same policy.
const vercelHeaders = headers.trim().split(/\r?\n\s*\r?\n/).map(block => {
  const [path, ...lines] = block.split(/\r?\n/);
  return {
    source: path.replace('*', '(.*)'),
    headers: lines.map(line => {
      const delimiter = line.indexOf(':');
      return { key: line.slice(0, delimiter).trim(), value: line.slice(delimiter + 1).trim() };
    }),
  };
});
await writeFile(join(distribution, 'vercel.json'), JSON.stringify({
  framework: null,
  headers: vercelHeaders,
}, null, 2) + '\n');
await writeFile(join(output, 'LICENSE.txt'), await getAsset(runtime, 'LICENSE'));
await writeFile(join(output, 'WHISPER-LICENSE.txt'), await getAsset('https://raw.githubusercontent.com/openai/whisper/main/', 'LICENSE'));
await writeFile(join(output, 'ORT-LICENSE.txt'), await getAsset('https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/', 'LICENSE'));
