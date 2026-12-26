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
