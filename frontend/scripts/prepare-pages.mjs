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
await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });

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

await copyFile(join(root, 'scripts/whisper-model-worker.mjs'), join(output, 'whisper-medium-worker.mjs'));
const headers = (await readFile(join(root, 'pages-headers'), 'utf8')).replace(
  "connect-src 'self' ",
  "connect-src 'self' https://huggingface.co https://*.cdn.hf.co https://*.hf.co https://*.huggingface.co ",
);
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
