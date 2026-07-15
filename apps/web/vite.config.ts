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
    // Bind all interfaces, not just loopback — required for the Docker
    // Compose path (docker-compose.yml) where the host reaches this
    // container only via its mapped port, never true loopback. A no-op for
    // local `pnpm dev` (binding 0.0.0.0 there is harmless).
    host: true,
    proxy: {
      '/v1': {
        // API_PROXY_TARGET lets docker-compose point this at the separate
        // `api` container (its own localhost is unrelated to this one's);
        // local dev falls back to localhost:8787 (8080 is Windows-excluded
        // on some machines, hence the API defaulting to 8787 there too).
        target: process.env.API_PROXY_TARGET ?? `http://localhost:${process.env.API_PORT ?? 8787}`,
        changeOrigin: false,
        // SSE needs buffering disabled; http-proxy streams responses by
        // default, so no special flag beyond keeping the connection open.
        ws: false,
      },
    },
  },
});
