import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev server proxies /v1 (including the SSE stream) to the local API so the
// browser always talks to a single origin, matching production.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/v1': {
        // 8787 default: 8080 sits in Windows' excluded port range on some machines.
        target: `http://localhost:${process.env.API_PORT ?? 8787}`,
        changeOrigin: false,
        // SSE needs buffering disabled; http-proxy streams responses by
        // default, so no special flag beyond keeping the connection open.
        ws: false,
      },
    },
  },
});
