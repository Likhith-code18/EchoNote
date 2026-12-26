import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from 'vite';

// Exercise the merged config, including command-line style overrides, without
// ever creating a listener on a non-loopback interface.
const root = fileURLToPath(new URL('../', import.meta.url));

for (const mode of ['server', 'preview']) {
  test(`Vite ${mode} refuses public listener overrides`, async () => {
    const resolve = config => resolveConfig({ root, ...config }, 'serve', 'development',
      'development', mode === 'preview');
    assert.equal((await resolve({}))[mode].host, '127.0.0.1');
    for (const host of [true, '0.0.0.0', '::', '192.0.2.1']) {
      await assert.rejects(resolve({ [mode]: { host } }), /loopback/);
    }
  });
}
