"""Prepare pinned Mithi Tiny assets for the browser build."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen
import sys

root = Path(sys.argv[1]) / 'mithi'
demo = 'https://huggingface.co/spaces/Oomni/mithi-tiny-demo/resolve/3638bcfb4a32ba0c0953e0fae7bfbfcb48b8c587/'
model = 'https://huggingface.co/Oomni/mithi-tiny/resolve/b56ed156bbcbd059bc70985542c01c16ed1d06ef/'
files = {name: demo + name for name in """
worker.mjs decoder_worker.mjs engine.mjs espeak_g2p.mjs mithi_py.zip mithi_en.zip README.md
vendor/espeak/COPYING vendor/espeak/espeak-ng.data vendor/espeak/espeak-ng.js
vendor/ort/ort-wasm-simd-threaded.mjs vendor/ort/ort.wasm.min.mjs
""".split()}
files.update({name: model + name for name in """
LICENSE onnx/files.json onnx/mithi.json onnx/depth.json onnx/voices.json onnx/depth.bin.gz
onnx/old2new.npy.gz onnx/spiece.model.gz onnx/decoder.onnx.gz onnx/reader.onnx.gz
onnx/word_encoder.onnx.gz onnx/writer_kv.onnx.gz onnx/writer_mem.onnx.gz
""".split()})
files['CREDITS.md'] = model + 'README.md'
files['vendor/ort/LICENSE'] = 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.20.1/LICENSE'

def fetch(name):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        return
    for attempt in range(3):
        try:
            with urlopen(files[name], timeout=80) as response:
                data = response.read()
            if not data or data.startswith(b'<!DOCTYPE'):
                raise ValueError(name)
            path.write_bytes(data)
            print(name,len(data),flush=True)
            return
        except Exception as error:
            print(name,str(error)[:65],flush=True)
            if attempt == 2:
                raise

with ThreadPoolExecutor(6) as pool:
    list(pool.map(fetch, files))

# EchoNote adaptation of Oomni's Apache-2.0 demo. Keep the pinned upstream
# file intact and emit a versioned worker. Fail loudly on upstream changes.
import json
worker = (root / 'worker.mjs').read_text(encoding='utf8')

def splice(start, end, replacement):
    global worker
    left = worker.index(start)
    right = worker.index(end, left)
    worker = worker[:left] + replacement + worker[right:]

# Pack the compressed graphs into one request. Cache the original response
# only after the entire download succeeds, then unpack each graph on demand.
manifest = json.loads((root / 'onnx/files.json').read_text())
offsets = {}
with (root / 'graphs-v1.bin').open('wb') as bundle:
    for path in sorted((root / 'onnx').iterdir()):
        if 'onnx/' + path.name not in files:
            continue
        data = path.read_bytes()
        offsets[path.name] = [bundle.tell(), len(data)]
        bundle.write(data)
    size = bundle.tell()

splice('let GRAPHS=', 'frontend||', """
const GRAPHS=%s, OTHER=%s;
""" % (json.dumps(manifest['graphs']), json.dumps(manifest['other'])))
splice('async function getFile', 'let cache=null', """
const offsets=%s;
let packed;
async function downloadPack() {
  const url=here('./graphs-v1.bin');
  let cache;
  const length=%d;
  try {
    cache=await caches.open('echonote-graphs-v1');
    const hit=await cache.match(url);
    if(hit) {
      const bytes=await hit.arrayBuffer();
      if(bytes.byteLength===length) return bytes;
      await cache.delete(url);
    }
  } catch { /* Private browsing may disable Cache Storage. */ }
  for(let attempt=0;attempt<3;attempt++) {
    try {
      const response=await fetch(url,{cache:attempt?'reload':'force-cache'});
      if(!response.ok) throw Error('Voice package unavailable');
      const data=await response.arrayBuffer();
      if(data.byteLength!==length) throw Error('Incomplete voice package');
      if(cache) void cache.put(url,new Response(data)).catch(()=>{});
      return data;
    } catch(error) {
      if(attempt===2) throw error;
      await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
    }
  }
}
async function getFile(url,onBytes) {
  if(url.includes('/onnx/')) {
    const [start,length]=offsets[url.split('/').pop()];
    const data=await (packed??=downloadPack());
    onBytes?.(length);
    const bytes=new Uint8Array(data,start,length);
    if(!url.endsWith('.gz')) return bytes;
    const stream=new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
""" % (json.dumps(offsets), size))
splice('const warm=', '}}let current=', '')
# Render complete phrases rather than splicing overlapping decoder windows.
# This avoids dropping tails when multiple short pieces are carried forward.
splice('const clock={start:null', 'const sec=', """
for (let i=0; i<pieces.length; i++) {
  if (current !== id) return;
  const {audio} = await engine.synthPiece(pieces[i],lang,voice,opts);
  if (current !== id) return;
  if (!audio.length) throw Error('Empty speech');
  samples += audio.length;
  chunks++;
  post({type:'chunk',id,piece:i,audio},[audio.buffer]);
}
""")
(root / 'speech-v4.mjs').write_text('// Modified by EchoNote: parallel startup and full phrase decoding.\n' + worker, encoding='utf8')
