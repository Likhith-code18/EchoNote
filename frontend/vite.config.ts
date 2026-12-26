import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'loopback-only',
      configResolved(config) {
        // CLI --host overrides the defaults for dev and preview. The dev
        // proxy must never turn remote requests into trusted local traffic.
        for (const host of [config.server.host, config.preview.host]) {
          if (host !== '127.0.0.1' && host !== '::1') {
            throw new Error('EchoNote requires a numeric loopback host.');
          }
        }
      },
    },
  ],
  preview: { host: '127.0.0.1' },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    cors: false,
    headers: { 'X-Frame-Options': 'DENY' },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: false,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8000',
        ws: true,
      },
    },
  },
});
